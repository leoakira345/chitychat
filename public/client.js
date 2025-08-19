// public/client.js
const socket = io();

const messages = document.getElementById('messages');
const form = document.getElementById('message-form');
const input = document.getElementById('message-input');
const currentUsernameSpan = document.getElementById('current-username');
const changeUsernameBtn = document.getElementById('change-username-btn');
const myUserIdDisplay = document.getElementById('my-user-id-display');
const typingIndicator = document.getElementById('typing-indicator');
const chatHeaderTitle = document.getElementById('chat-header-title');

// Friend related elements
const addFriendBtn = document.getElementById('add-friend-btn');
const friendSearchModal = document.getElementById('friend-search-modal');
const closeSearchModalBtn = document.getElementById('close-search-modal');
const searchUserInput = document.getElementById('search-user-input');
const searchUserBtn = document.getElementById('search-user-btn');
const searchResultsDiv = document.getElementById('search-results');
const friendsListUl = document.getElementById('friends-list');
const friendRequestsListUl = document.getElementById('friend-requests-list');
const publicChatBtn = document.getElementById('public-chat-btn');

let username = localStorage.getItem('chittyChattUsername') || `Guest-${Math.floor(Math.random() * 1000)}`;
let myUserId = localStorage.getItem('chittyChattUserId'); // Try to retrieve existing ID
let activeChatTargetId = null; // null for public chat, userId for private chat
let activeChatTargetName = 'Public Chat'; // Display name for current chat

// Store friends and pending requests
// Map: userId -> { userId: string, username: string }
const friends = new Map();
const pendingFriendRequests = new Map(); // Requests received by me

currentUsernameSpan.textContent = username;
chatHeaderTitle.textContent = activeChatTargetName;

// --- Initial Registration with Server ---
// Wrap the registration inside the socket’s connect event to ensure the socket is ready.
socket.on("connect", () => {
    console.log("✅ Connected to server, registering user...");
    socket.emit("register user", {
        userId: myUserId,
        username: username
    });
});

// --- Socket Listeners ---

socket.on('your id', (data) => {
    myUserId = data.userId;
    username = data.username; // Server might have updated username if it was a guest
    localStorage.setItem('chittyChattUserId', myUserId);
    localStorage.setItem('chittyChattUsername', username);
    myUserIdDisplay.textContent = `My ID: ${myUserId}`;
    currentUsernameSpan.textContent = username;
    console.log(`My User ID: ${myUserId}, Username: ${username}`);
});

socket.on('your friends and requests', (data) => {
    friends.clear();
    data.friends.forEach(f => friends.set(f.userId, f));
    pendingFriendRequests.clear();
    data.pendingRequests.forEach(r => pendingFriendRequests.set(r.userId, r));
    renderFriendsList();
    renderFriendRequests();
});

// Listen for incoming public messages
socket.on('chat message', (msg) => {
    // Only add if it's not our own message (we added ours immediately)
    // Or if it's a public message and we are in public chat
    if (activeChatTargetId === null) {
        addMessage(msg, msg.userId === myUserId);
    }
    typingIndicator.textContent = ''; // Clear typing indicator when a message arrives
});

// Listen for incoming private messages
socket.on('private message', (msg) => {
    // If the message is for the currently active private chat, display it
    if (msg.from === activeChatTargetId || msg.to === activeChatTargetId) {
        addMessage(msg, msg.from === myUserId, true); // isPrivate = true
    } else if (msg.from !== myUserId) {
        // Optional: Notify user about new private message from someone else
        console.log(`New private message from ${msg.fromUsername} (not active chat)`);
        // You could add a visual notification here
    }
    typingIndicator.textContent = ''; // Clear typing indicator
});

// Handle public typing indicator
let publicTypingTimeout;
socket.on('typing', (typerUsername) => {
    if (activeChatTargetId === null && typerUsername !== username) {
        typingIndicator.textContent = `${typerUsername} is typing...`;
    }
});

socket.on('stop typing', (typerUsername) => {
    if (activeChatTargetId === null && typingIndicator.textContent.includes(typerUsername)) {
        typingIndicator.textContent = '';
    }
});

// Handle private typing indicator
let privateTypingTimeout;
socket.on('private typing', (data) => {
    if (activeChatTargetId === data.from && data.from !== myUserId) {
        typingIndicator.textContent = `${data.fromUsername} is typing...`;
    }
});

socket.on('stop private typing', (data) => {
    if (activeChatTargetId === data.from && typingIndicator.textContent.includes(data.fromUsername)) {
        typingIndicator.textContent = '';
    }
});

// --- Friend Management Socket Listeners ---

socket.on('user search result', (data) => {
    searchResultsDiv.innerHTML = '';
    if (data.found) {
        const p = document.createElement('p');
        p.textContent = `Found: ${data.username} (ID: ${data.userId})`;
        searchResultsDiv.appendChild(p);

        if (friends.has(data.userId)) {
            const span = document.createElement('span');
            span.textContent = ' (Already friends)';
            span.style.color = 'green';
            p.appendChild(span);
        } else if (pendingFriendRequests.has(data.userId)) {
            const span = document.createElement('span');
            span.textContent = ' (Has sent you a request)';
            span.style.color = 'orange';
            p.appendChild(span);
            const acceptBtn = document.createElement('button');
            acceptBtn.textContent = 'Accept Request';
            acceptBtn.onclick = () => socket.emit('accept friend request', data.userId);
            searchResultsDiv.appendChild(acceptBtn);
        } else if (Array.from(socket.pendingSent || []).includes(data.userId)) { // Assuming client tracks sent requests
            const span = document.createElement('span');
            span.textContent = ' (Request already sent)';
            span.style.color = 'gray';
            p.appendChild(span);
        } else {
            const sendRequestBtn = document.createElement('button');
            sendRequestBtn.textContent = 'Send Friend Request';
            sendRequestBtn.onclick = () => socket.emit('send friend request', data.userId);
            searchResultsDiv.appendChild(sendRequestBtn);
        }
    } else {
        searchResultsDiv.textContent = 'User not found.';
    }
});

socket.on('friend request status', (data) => {
    alert(data.message);
    if (data.success) {
        friendSearchModal.style.display = 'none'; // Close modal on success
    }
});

socket.on('friend request received', (data) => {
    alert(`${data.username} (ID: ${data.userId}) wants to be your friend!`);
    pendingFriendRequests.set(data.userId, data);
    renderFriendRequests();
});

socket.on('friend accepted', (data) => {
    alert(`${data.username} is now your friend!`);
    friends.set(data.userId, data);
    pendingFriendRequests.delete(data.userId); // Remove from pending if it was there
    renderFriendsList();
    renderFriendRequests();
});

socket.on('friend declined', (data) => {
    alert(`${data.username} declined your friend request.`);
    // No need to update friends list, just notify
});

// --- UI Rendering Functions ---

function scrollToBottom() {
    messages.scrollTop = messages.scrollHeight;
}

function addMessage(msg, isSelf = false, isPrivate = false) {
    const item = document.createElement('li');
    item.classList.add(isSelf ? 'sent' : 'received');
    if (isPrivate) {
        item.classList.add('private-message');
    }

    const usernameSpan = document.createElement('span');
    usernameSpan.classList.add('username');
    if (isSelf) {
        usernameSpan.textContent = 'You';
    } else if (isPrivate) {
        usernameSpan.textContent = msg.fromUsername;
    } else {
        usernameSpan.textContent = msg.username;
    }

    const messageText = document.createElement('div');
    messageText.textContent = msg.text;

    const timestampSpan = document.createElement('span');
    timestampSpan.classList.add('timestamp');
    timestampSpan.textContent = new Date(msg.timestamp).toLocaleTimeString();

    item.appendChild(usernameSpan);
    item.appendChild(messageText);
    item.appendChild(timestampSpan);
    messages.appendChild(item);
    scrollToBottom();
}

function renderFriendsList() {
    friendsListUl.innerHTML = '';
    if (friends.size === 0) {
        const li = document.createElement('li');
        li.textContent = 'No friends yet.';
        friendsListUl.appendChild(li);
        return;
    }
    friends.forEach(friend => {
        const li = document.createElement('li');
        li.classList.add('friend-item');
        li.dataset.userId = friend.userId;
        li.textContent = friend.username;
        li.addEventListener('click', () => switchChat(friend.userId, friend.username));
        friendsListUl.appendChild(li);
    });
}

function renderFriendRequests() {
    friendRequestsListUl.innerHTML = '';
    if (pendingFriendRequests.size === 0) {
        const li = document.createElement('li');
        li.textContent = 'No pending requests.';
        friendRequestsListUl.appendChild(li);
        return;
    }
    pendingFriendRequests.forEach(requester => {
        const li = document.createElement('li');
        li.classList.add('friend-request-item');
        li.innerHTML = `
            <span>${requester.username} (ID: ${requester.userId})</span>
            <button class="accept-btn" data-user-id="${requester.userId}">Accept</button>
            <button class="decline-btn" data-user-id="${requester.userId}">Decline</button>
        `;
        friendRequestsListUl.appendChild(li);
    });

    // Add event listeners to new buttons
    document.querySelectorAll('.accept-btn').forEach(button => {
        button.onclick = () => socket.emit('accept friend request', button.dataset.userId);
    });
    document.querySelectorAll('.decline-btn').forEach(button => {
        button.onclick = () => socket.emit('decline friend request', button.dataset.userId);
    });
}

function switchChat(targetId, targetName) {
    activeChatTargetId = targetId;
    activeChatTargetName = targetName;
    chatHeaderTitle.textContent = `Chat with ${targetName}`;
    messages.innerHTML = ''; // Clear messages when switching chat
    typingIndicator.textContent = ''; // Clear typing indicator
    scrollToBottom();
    // In a real app, you'd load message history here
}

// --- Event Listeners ---

// Handle sending messages
form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (input.value.trim()) {
        const messageText = input.value.trim();
        if (activeChatTargetId === null) {
            // Public chat
            const messageData = {
                username: username,
                userId: myUserId,
                text: messageText,
                timestamp: new Date().toISOString()
            };
            socket.emit('chat message', messageData);
            addMessage(messageData, true); // Add own message immediately
            socket.emit('stop typing', username); // Stop typing after sending
        } else {
            // Private chat
            const messageData = {
                from: myUserId,
                fromUsername: username,
                to: activeChatTargetId,
                text: messageText,
                timestamp: new Date().toISOString()
            };
            socket.emit('private message', { to: activeChatTargetId, text: messageText });
            addMessage(messageData, true, true); // Add own private message immediately
            socket.emit('stop private typing', activeChatTargetId); // Stop typing after sending
        }
        input.value = '';
    }
});

// Handle typing indicator
let typingTimeout;
input.addEventListener('input', () => {
    if (activeChatTargetId === null) {
        socket.emit('typing', username);
        clearTimeout(publicTypingTimeout);
        publicTypingTimeout = setTimeout(() => {
            socket.emit('stop typing', username);
        }, 3000); // Stop typing after 3 seconds of no input
    } else {
        socket.emit('private typing', activeChatTargetId);
        clearTimeout(privateTypingTimeout);
        privateTypingTimeout = setTimeout(() => {
            socket.emit('stop private typing', activeChatTargetId);
        }, 3000); // Stop typing after 3 seconds of no input
    }
});

// Handle username change
changeUsernameBtn.addEventListener('click', () => {
    const newUsername = prompt('Enter your new username:');
    if (newUsername && newUsername.trim() !== '' && newUsername.trim() !== username) {
        username = newUsername.trim();
        localStorage.setItem('chittyChattUsername', username);
        currentUsernameSpan.textContent = username;
        // Re-register with server to update username
        socket.emit('register user', { userId: myUserId, username: username });
        alert(`Your username has been changed to ${username}`);
    }
});

// --- Add Friend Modal Logic ---
addFriendBtn.addEventListener('click', () => {
    friendSearchModal.style.display = 'flex';
    searchUserInput.value = '';
    searchResultsDiv.innerHTML = '';
});

closeSearchModalBtn.addEventListener('click', () => {
    friendSearchModal.style.display = 'none';
});

searchUserBtn.addEventListener('click', () => {
    const query = searchUserInput.value.trim();
    if (query) {
        socket.emit('search user', query);
    } else {
        searchResultsDiv.textContent = 'Please enter a User ID.';
    }
});

// Switch to public chat
publicChatBtn.addEventListener('click', () => {
    switchChat(null, 'Public Chat');
});

// Initial scroll to bottom
scrollToBottom();