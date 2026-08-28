const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static('public'));

let gameState = {
    players: {},
    deck: createDeck(),
    hostId: null,
    isStarted: false,
    turnOrder: [],       
    currentTurnIndex: 0,
    
    phase: 'ACTION', 
    pendingAction: null,
    announcement: '', 
    loserId: null,    
    afterDiscard: ''  
};

function createDeck() {
    const roles = ['Công tước', 'Sát thủ', 'Đội trưởng', 'Đại sứ', 'Nữ tước'];
    let deck = [];
    roles.forEach(role => {
        for (let i = 0; i < 15; i++) {
            deck.push(role);
        }
    });
    return deck.sort(() => Math.random() - 0.5);
}

function nextTurn() {
    let nextId;
    let loopCount = 0;
    do {
        gameState.currentTurnIndex = (gameState.currentTurnIndex + 1) % gameState.turnOrder.length;
        nextId = gameState.turnOrder[gameState.currentTurnIndex];
        loopCount++;
        if (loopCount > gameState.turnOrder.length) break; 
    } while (!gameState.players[nextId] || !gameState.players[nextId].isAlive);
    
    gameState.phase = 'ACTION';
    gameState.pendingAction = null;
    gameState.announcement = '';
    io.emit('update_state', gameState);
}

function resolveAction() {
    let action = gameState.pendingAction;
    let actor = gameState.players[action.actorId];
    
    if (!actor || !actor.isAlive) return nextTurn();

    if (action.type === 'foreign_aid') actor.coins += 2;
    else if (action.type === 'tax') actor.coins += 3;
    else if (action.type === 'steal') {
        actor.coins += 2;
        let target = gameState.players[action.targetId];
        if (target) target.coins = Math.max(0, target.coins - 2);
    }
    else if (action.type === 'assassinate') {
        actor.coins -= 3;
        gameState.phase = 'LOSE_CARD';
        gameState.loserId = action.targetId;
        gameState.afterDiscard = 'NEXT_TURN';
        gameState.announcement = `ÁM SÁT THÀNH CÔNG! ${gameState.players[action.targetId].name} phải bỏ 1 lá bài.`;
        io.emit('update_state', gameState);
        return;
    }
    else if (action.type === 'exchange') {
        let numCards = actor.cards.length;
        gameState.deck.push(...actor.cards);
        gameState.deck = gameState.deck.sort(() => Math.random() - 0.5); 
        actor.cards = []; 
        for (let i = 0; i < numCards; i++) {
            actor.cards.push(gameState.deck.pop()); 
        }
        gameState.announcement = `ĐỔI BÀI THÀNH CÔNG! ${actor.name} đã tráo bài mới.`;
    }

    nextTurn();
}

function handleChallenge(targetId, challengerId, claimedCard, challengeContext) {
    let targetPlayer = gameState.players[targetId];
    let challenger = gameState.players[challengerId];
    let isTruth = targetPlayer.cards.includes(claimedCard);

    gameState.phase = 'LOSE_CARD';
    
    if (isTruth) {
        gameState.announcement = `NGHI NGỜ SAI! ${targetPlayer.name} có ${claimedCard} thật. ${challenger.name} bị mất 1 lá bài!`;
        
        targetPlayer.cards.splice(targetPlayer.cards.indexOf(claimedCard), 1);
        gameState.deck.push(claimedCard);
        gameState.deck = gameState.deck.sort(() => Math.random() - 0.5); 
        targetPlayer.cards.push(gameState.deck.pop()); 
        
        gameState.loserId = challengerId;
        gameState.afterDiscard = (challengeContext === 'ACTION') ? 'RESOLVE_ACTION' : 'NEXT_TURN';
    } else {
        gameState.announcement = `NGHI NGỜ ĐÚNG! ${targetPlayer.name} nói dối (không có ${claimedCard}). ${targetPlayer.name} bị mất 1 lá bài!`;
        
        gameState.loserId = targetId;
        gameState.afterDiscard = (challengeContext === 'ACTION') ? 'NEXT_TURN' : 'RESOLVE_ACTION';
    }
    io.emit('update_state', gameState);
}

io.on('connection', (socket) => {
    socket.on('join_game', (playerName) => {
        if (gameState.isStarted) return socket.emit('error_message', 'Game đã bắt đầu!');
        if (gameState.deck.length < 2) gameState.deck = createDeck(); 
        
        gameState.players[socket.id] = {
            name: playerName || `Người chơi ${Object.keys(gameState.players).length + 1}`,
            coins: 2,
            cards: [gameState.deck.pop(), gameState.deck.pop()],
            isAlive: true
        };

        if (Object.keys(gameState.players).length === 1) gameState.hostId = socket.id;
        io.emit('update_state', gameState);
    });

    socket.on('start_game', () => {
        const playerIds = Object.keys(gameState.players);
        if (socket.id === gameState.hostId && playerIds.length >= 2) {
            gameState.isStarted = true;
            gameState.turnOrder = playerIds; 
            gameState.currentTurnIndex = 0;  
            gameState.phase = 'ACTION';
            io.emit('update_state', gameState);
        }
    });

    socket.on('play_action', (actionType, targetId) => {
        if (!gameState.isStarted || gameState.phase !== 'ACTION') return;
        if (socket.id !== gameState.turnOrder[gameState.currentTurnIndex]) return; 
        let player = gameState.players[socket.id];

        if (actionType === 'income') {
            player.coins += 1;
            nextTurn();
        } else if (actionType === 'coup' && player.coins >= 7) {
            player.coins -= 7;
            gameState.phase = 'LOSE_CARD';
            gameState.loserId = targetId;
            gameState.afterDiscard = 'NEXT_TURN';
            gameState.announcement = `ĐẢO CHÍNH! ${gameState.players[targetId].name} phải bỏ 1 lá bài.`;
            io.emit('update_state', gameState);
        } else {
            let claimed = null; let canBlock = false; let blockRoles = [];
            if (actionType === 'tax') claimed = 'Công tước';
            else if (actionType === 'assassinate') { claimed = 'Sát thủ'; canBlock = true; blockRoles = ['Nữ tước']; }
            else if (actionType === 'steal') { claimed = 'Đội trưởng'; canBlock = true; blockRoles = ['Đội trưởng', 'Đại sứ']; }
            else if (actionType === 'exchange') { claimed = 'Đại sứ'; }
            else if (actionType === 'foreign_aid') { canBlock = true; blockRoles = ['Công tước']; }

            gameState.phase = 'REACTION';
            gameState.pendingAction = { type: actionType, actorId: socket.id, targetId: targetId, claimedCard: claimed, canBlock: canBlock, blockRoles: blockRoles, passedPlayers: [] };
            io.emit('update_state', gameState);
        }
    });

    socket.on('react_action', (reactionType, blockRoleClaim) => {
        let pending = gameState.pendingAction;
        let aliveCount = Object.values(gameState.players).filter(p => p.isAlive).length;

        if (reactionType === 'pass') {
            if (!pending.passedPlayers.includes(socket.id)) pending.passedPlayers.push(socket.id);
            if (pending.passedPlayers.length >= aliveCount - 1) resolveAction(); 
            else io.emit('update_state', gameState);
        } 
        else if (reactionType === 'block') {
            gameState.phase = 'BLOCK_REACTION';
            pending.blockerId = socket.id;
            pending.blockClaimedCard = blockRoleClaim || pending.blockRoles[0];
            pending.blockPassedPlayers = [];
            gameState.announcement = `⚠️ ${gameState.players[socket.id].name} đã CHẶN bằng ${pending.blockClaimedCard}!`;
            io.emit('update_state', gameState);
        }
        else if (reactionType === 'challenge') {
            handleChallenge(pending.actorId, socket.id, pending.claimedCard, 'ACTION');
        }
    });

    socket.on('block_react_action', (reactionType) => {
        let pending = gameState.pendingAction;
        let aliveCount = Object.values(gameState.players).filter(p => p.isAlive).length;

        if (reactionType === 'pass') {
            if (!pending.blockPassedPlayers.includes(socket.id)) pending.blockPassedPlayers.push(socket.id);
            if (pending.blockPassedPlayers.length >= aliveCount - 1) nextTurn(); 
            else io.emit('update_state', gameState);
        }
        else if (reactionType === 'challenge') {
            handleChallenge(pending.blockerId, socket.id, pending.blockClaimedCard, 'BLOCK');
        }
    });

    socket.on('discard_card', (cardIndex) => {
        if (gameState.phase !== 'LOSE_CARD' || socket.id !== gameState.loserId) return;
        let player = gameState.players[socket.id];
        
        player.cards.splice(cardIndex, 1);
        if (player.cards.length === 0) player.isAlive = false;
        
        if (gameState.afterDiscard === 'RESOLVE_ACTION') resolveAction();
        else nextTurn();
    });

    socket.on('disconnect', () => {
        if (gameState.players[socket.id]) {
            delete gameState.players[socket.id];
            if (socket.id === gameState.hostId) {
                const remaining = Object.keys(gameState.players);
                if (remaining.length > 0) gameState.hostId = remaining[0]; 
                else { gameState.isStarted = false; gameState.turnOrder = []; }
            }
            io.emit('update_state', gameState);
        }
    });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`🚀 Server đang chạy tại cổng ${PORT}`));