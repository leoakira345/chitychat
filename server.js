// server.js
console.log("🚀 Server file is running...");
require('dotenv').config(); // Load environment variables from .env file
const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const path = require('path');
const { v4: uuidv4 } = require('uuid'); // For generating unique user IDs

const app = express();
const server = http.createServer(app);
const io = socketIo(server);

const PORT = process.env.PORT || 3000;

// --- In-memory User and Friendship Storage ---
// IMPORTANT: This data is lost when the server restarts.
// For a production app, you'd use a database (e.g., MongoDB, PostgreSQL).

// Map: userId -> { socketId: string, username: string, userId: string, friends: Set<string>, pendingSent: Set<string>, pendingReceived: Set<string> }
const users = new Map();
// Map: socketId -> userId (for quick lookup)
const socketIdToUserId = new Map();

// Serve static files from the 'public' directory
app.use(express.static(path.join(__dirname, 'public')));

// Basic route to serve the index.html file
app.get('/', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// --- Socket.IO for Real-time Communication ---

io.on('connection', (socket) => {
    console.log('A user connected:', socket.id);

    let currentUserId; // Will be set after initial handshake

    // Client sends their desired username and potentially a stored userId
    socket.on('register user', (data) => {
        let userId = data.userId || uuidv4();
        let username = data.username || `Guest-${Math.floor(Math.random() * 1000)}`;

        // Ensure userId is unique if newly generated
        while (users.has(userId) && users.get(userId).socketId !== socket.id) {
            userId = uuidv4(); // Regenerate if collision (unlikely for UUIDs but good practice)
        }

        currentUserId = userId;
        socketIdToUserId.set(socket.id, currentUserId);

        // If user already exists (e.g., reconnected with same ID), update their socketId
        if (users.has(currentUserId)) {
            const existingUser = users.get(currentUserId);
            existingUser.socketId = socket.id;
            existingUser.username = username; // Update username in case it changed
            console.log(`User ${username} (${currentUserId}) reconnected.`);
        } else {
            // New user
            users.set(currentUserId, {
                socketId: socket.id,
                username: username,
                userId: currentUserId,
                friends: new Set(),
                pendingSent: new Set(),
                pendingReceived: new Set()
            });
            console.log(`New user registered: ${username} (${currentUserId})`);
        }

        const currentUser = users.get(currentUserId);

        // Send back the confirmed userId and username
        socket.emit('your id', { userId: currentUserId, username: currentUser.username });

        // Send initial friends list and pending requests
        const friendsList = Array.from(currentUser.friends).map(friendId => {
            const friend = users.get(friendId);
            return friend ? { userId: friend.userId, username: friend.username } : null;
        }).filter(Boolean);

        const pendingRequests = Array.from(currentUser.pendingReceived).map(requesterId => {
            const requester = users.get(requesterId);
            return requester ? { userId: requester.userId, username: requester.username } : null;
        }).filter(Boolean);

        socket.emit('your friends and requests', { friends: friendsList, pendingRequests: pendingRequests });

        // Notify all users about new user (optional, for a user list feature)
        io.emit('user joined', { userId: currentUserId, username: currentUser.username });
    });

    // Handle incoming public chat messages
    socket.on('chat message', (msg) => {
        const sender = users.get(currentUserId);
        if (!sender) return; // User not registered yet

        const messageData = {
            username: sender.username,
            userId: sender.userId,
            text: msg.text,
            timestamp: new Date().toISOString()
        };
        console.log(`Public message from ${sender.username} (${sender.userId}): ${msg.text}`);
        io.emit('chat message', messageData); // Broadcast to all connected clients
    });

    // Handle incoming private messages
    socket.on('private message', (msg) => {
        const sender = users.get(currentUserId);
        const receiver = users.get(msg.to);

        if (!sender || !receiver || !sender.friends.has(receiver.userId)) {
            console.log(`Private message failed: Sender ${currentUserId} or Receiver ${msg.to} not found or not friends.`);
            socket.emit('message error', 'Could not send private message. User not found or not friends.');
            return;
        }

        const messageData = {
            from: sender.userId,
            fromUsername: sender.username,
            to: receiver.userId,
            text: msg.text,
            timestamp: new Date().toISOString()
        };

        console.log(`Private message from ${sender.username} to ${receiver.username}: ${msg.text}`);

        // Send to sender (for their own chat history)
        socket.emit('private message', messageData);
        // Send to receiver
        io.to(receiver.socketId).emit('private message', messageData);
    });

    // Handle user typing status (public chat)
    socket.on('typing', (username) => {
        socket.broadcast.emit('typing', username); // Broadcast to all except sender
    });

    socket.on('stop typing', (username) => {
        socket.broadcast.emit('stop typing', username);
    });

    // Handle private typing status
    socket.on('private typing', (targetUserId) => {
        const sender = users.get(currentUserId);
        const receiver = users.get(targetUserId);
        if (sender && receiver && sender.friends.has(receiver.userId)) {
            io.to(receiver.socketId).emit('private typing', { from: sender.userId, fromUsername: sender.username });
        }
    });

    socket.on('stop private typing', (targetUserId) => {
        const sender = users.get(currentUserId);
        const receiver = users.get(targetUserId);
        if (sender && receiver && sender.friends.has(receiver.userId)) {
            io.to(receiver.socketId).emit('stop private typing', { from: sender.userId, fromUsername: sender.username });
        }
    });

    // --- Friend Management Events ---

    // Search for a user by ID
    socket.on('search user', (queryUserId) => {
        const foundUser = users.get(queryUserId);
        if (foundUser && foundUser.userId !== currentUserId) { // Cannot search self
            socket.emit('user search result', {
                found: true,
                userId: foundUser.userId,
                username: foundUser.username
            });
        } else {
            socket.emit('user search result', { found: false });
        }
    });

    // Send a friend request
    socket.on('send friend request', (targetUserId) => {
        const sender = users.get(currentUserId);
        const target = users.get(targetUserId);

        if (!sender || !target || sender.userId === target.userId) {
            socket.emit('friend request status', { success: false, message: 'Invalid user or cannot send request to self.' });
            return;
        }

        if (sender.friends.has(target.userId)) {
            socket.emit('friend request status', { success: false, message: 'Already friends.' });
            return;
        }

        if (sender.pendingSent.has(target.userId)) {
            socket.emit('friend request status', { success: false, message: 'Request already sent.' });
            return;
        }

        if (sender.pendingReceived.has(target.userId)) {
            // If target has already sent a request to sender, auto-accept
            console.log(`Auto-accepting request between ${sender.username} and ${target.username}`);
            sender.pendingReceived.delete(target.userId);
            target.pendingSent.delete(sender.userId);

            sender.friends.add(target.userId);
            target.friends.add(sender.userId);

            socket.emit('friend accepted', { userId: target.userId, username: target.username });
            io.to(target.socketId).emit('friend accepted', { userId: sender.userId, username: sender.username });

            // Update friends list for both
            const senderFriends = Array.from(sender.friends).map(id => ({ userId: id, username: users.get(id)?.username }));
            const senderPending = Array.from(sender.pendingReceived).map(id => ({ userId: id, username: users.get(id)?.username }));
            socket.emit('your friends and requests', { friends: senderFriends, pendingRequests: senderPending });

            const targetFriends = Array.from(target.friends).map(id => ({ userId: id, username: users.get(id)?.username }));
            const targetPending = Array.from(target.pendingReceived).map(id => ({ userId: id, username: users.get(id)?.username }));
            io.to(target.socketId).emit('your friends and requests', { friends: targetFriends, pendingRequests: targetPending });

            socket.emit('friend request status', { success: true, message: 'Friend request auto-accepted!' });
            return;
        }

        sender.pendingSent.add(target.userId);
        target.pendingReceived.add(sender.userId);

        socket.emit('friend request status', { success: true, message: 'Friend request sent!' });
        io.to(target.socketId).emit('friend request received', { userId: sender.userId, username: sender.username });
        console.log(`Friend request sent from ${sender.username} to ${target.username}`);
    });

    // Accept a friend request
    socket.on('accept friend request', (requesterId) => {
        const currentUser = users.get(currentUserId);
        const requester = users.get(requesterId);

        if (!currentUser || !requester || !currentUser.pendingReceived.has(requester.userId)) {
            socket.emit('friend request status', { success: false, message: 'Invalid request to accept.' });
            return;
        }

        currentUser.pendingReceived.delete(requester.userId);
        requester.pendingSent.delete(currentUser.userId);

        currentUser.friends.add(requester.userId);
        requester.friends.add(currentUser.userId);

        socket.emit('friend accepted', { userId: requester.userId, username: requester.username });
        io.to(requester.socketId).emit('friend accepted', { userId: currentUser.userId, username: currentUser.username });

        // Update friends list and pending requests for both
        const currentUserFriends = Array.from(currentUser.friends).map(id => ({ userId: id, username: users.get(id)?.username }));
        const currentUserPending = Array.from(currentUser.pendingReceived).map(id => ({ userId: id, username: users.get(id)?.username }));
        socket.emit('your friends and requests', { friends: currentUserFriends, pendingRequests: currentUserPending });

        const requesterFriends = Array.from(requester.friends).map(id => ({ userId: id, username: users.get(id)?.username }));
        const requesterPending = Array.from(requester.pendingReceived).map(id => ({ userId: id, username: users.get(id)?.username }));
        io.to(requester.socketId).emit('your friends and requests', { friends: requesterFriends, pendingRequests: requesterPending });

        console.log(`${currentUser.username} accepted friend request from ${requester.username}`);
    });

    // Decline a friend request
    socket.on('decline friend request', (requesterId) => {
        const currentUser = users.get(currentUserId);
        const requester = users.get(requesterId);

        if (!currentUser || !requester || !currentUser.pendingReceived.has(requester.userId)) {
            socket.emit('friend request status', { success: false, message: 'Invalid request to decline.' });
            return;
        }

        currentUser.pendingReceived.delete(requester.userId);
        requester.pendingSent.delete(currentUser.userId);

        socket.emit('friend request status', { success: true, message: 'Friend request declined.' });
        io.to(requester.socketId).emit('friend declined', { userId: currentUser.userId, username: currentUser.username });
        
        // Update pending requests for current user
        const currentUserPending = Array.from(currentUser.pendingReceived).map(id => ({ userId: id, username: users.get(id)?.username }));
        socket.emit('your friends and requests', { friends: Array.from(currentUser.friends).map(id => ({ userId: id, username: users.get(id)?.username })), pendingRequests: currentUserPending });

        console.log(`${currentUser.username} declined friend request from ${requester.username}`);
    });

    // Handle disconnection
    socket.on('disconnect', () => {
        console.log('User disconnected:', socket.id);
        const userId = socketIdToUserId.get(socket.id);
        if (userId && users.has(userId)) {
            // In a real app, you might mark them offline instead of deleting
            // For this in-memory example, we'll remove their socketId
            // but keep their user data (friends, etc.) in case they reconnect.
            const user = users.get(userId);
            user.socketId = null; // Mark socket as null
            socketIdToUserId.delete(socket.id);
            console.log(`User ${user.username} (${userId}) disconnected. Socket removed.`);
            io.emit('user left', { userId: userId, username: user.username }); // Notify others
        }
    });
});

// Start the server
server.listen(PORT, () => {
    console.log(`Chitty Chatt server running on http://localhost:${PORT}`);
});