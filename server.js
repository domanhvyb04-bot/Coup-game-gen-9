const express = require('express');
const http = require('http');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);

app.use(express.static('public'));

let gameState = {
    players: {},
    deck: createDeck(3), // Khởi tạo mặc định 3 lá mỗi chất
    hostId: null,
    isStarted: false,
    turnOrder: [],       
    currentTurnIndex: 0,
    
    phase: 'LOBBY', 
    pendingAction: null,
    announcement: '', 
    loserId: null,    
    afterDiscard: '',
    winner: null
};

// Hàm tạo bộ bài với số lượng tùy chỉnh (mặc định 3 lá mỗi loại)
function createDeck(count = 3) {
    const roles = ['Công tước', 'Sát thủ', 'Đội trưởng', 'Đại sứ', 'Nữ tước'];
    let deck = [];
    roles.forEach(role => {
        for (let i = 0; i < count; i++) {
            deck.push(role);
        }
    });
    return deck.sort(() => Math.random() - 0.5);
}

function checkWinCondition() {
    let alivePlayers = Object.values(gameState.players).filter(p => !p.isSpectator && p.isAlive);
    if (gameState.isStarted && alivePlayers.length === 1) {
        gameState.phase = 'END_GAME';
        gameState.winner = alivePlayers[0].name;
        gameState.announcement = `🏆 TRÒ CHƠI KẾT THÚC! ${gameState.winner.toUpperCase()} LÀ NGƯỜI SỐNG SÓT CUỐI CÙNG! 🏆`;
        io.emit('update_state', gameState);
        return true;
    }
    return false;
}

function checkRestartGame() {
    let allReady = Object.values(gameState.players).every(p => p.wantsToPlayAgain);
    if (allReady && Object.keys(gameState.players).length > 0) {
        gameState.isStarted = false;
        gameState.phase = 'LOBBY';
        gameState.winner = null;
        gameState.announcement = 'Đã sẵn sàng cho ván mới!';
        
        let playerIds = Object.keys(gameState.players).filter(id => !gameState.players[id].isSpectator);
        
        // Tự động tính toán số lá bài cần thiết cho ván mới (Đảm bảo đủ phát và có dư để đổi)
        let requiredK = Math.max(3, Math.ceil((playerIds.length * 2 + 5) / 5));
        gameState.deck = createDeck(requiredK);

        for (let id in gameState.players) {
            let p = gameState.players[id];
            p.wantsToPlayAgain = false;
            if (!p.isSpectator) {
                p.coins = 2;
                p.cards = [gameState.deck.pop(), gameState.deck.pop()];
                p.isAlive = true;
            }
        }
    }
}

function nextTurn() {
    let nextId;
    let loopCount = 0;
    do {
        gameState.currentTurnIndex = (gameState.currentTurnIndex + 1) % gameState.turnOrder.length;
        nextId = gameState.turnOrder[gameState.currentTurnIndex];
        loopCount++;
        if (loopCount > gameState.turnOrder.length) break; 
    } while (!gameState.players[nextId] || !gameState.players[nextId].isAlive || gameState.players[nextId].isSpectator);
    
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
    
    socket.on('join_game', (playerName, requestMode) => {
        let isSpec = (requestMode === 'spectator') || gameState.isStarted; 
        
        let playerCount = Object.values(gameState.players).filter(p => !p.isSpectator).length;
        if (playerCount >= 50 && !isSpec) return socket.emit('error_message', 'Phòng chơi đã đủ 50 người!');
        
        // CƠ CHẾ TỰ ĐỘNG THÊM BÀI NẾU THIẾU
        if (!isSpec) {
            while (gameState.deck.length < 2) {
                const roles = ['Công tước', 'Sát thủ', 'Đội trưởng', 'Đại sứ', 'Nữ tước'];
                roles.forEach(r => gameState.deck.push(r));
                gameState.deck.sort(() => Math.random() - 0.5); // Xáo trộn lại
            }
        }
        
        gameState.players[socket.id] = {
            name: playerName || `Người chơi ${Object.keys(gameState.players).length + 1}`,
            isSpectator: isSpec,
            coins: isSpec ? 0 : 2,
            cards: isSpec ? [] : [gameState.deck.pop(), gameState.deck.pop()],
            isAlive: !isSpec,
            wantsToPlayAgain: false
        };

        if (Object.keys(gameState.players).length === 1) gameState.hostId = socket.id;
        io.emit('update_state', gameState);
    });

    socket.on('start_game', () => {
        const playerIds = Object.keys(gameState.players).filter(id => !gameState.players[id].isSpectator);
        if (socket.id === gameState.hostId && playerIds.length >= 2) {
            gameState.isStarted = true;
            gameState.turnOrder = playerIds; 
            gameState.currentTurnIndex = 0;  
            gameState.phase = 'ACTION';
            gameState.announcement = 'Trò chơi bắt đầu!';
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
        let aliveCount = Object.values(gameState.players).filter(p => p.isAlive && !p.isSpectator).length;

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
        let aliveCount = Object.values(gameState.players).filter(p => p.isAlive && !p.isSpectator).length;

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
        
        if (checkWinCondition()) return; 

        if (gameState.afterDiscard === 'RESOLVE_ACTION') resolveAction();
        else nextTurn();
    });

    socket.on('play_again', () => {
        if (gameState.phase !== 'END_GAME') return;
        let player = gameState.players[socket.id];
        if (player) player.wantsToPlayAgain = true;

        checkRestartGame();
        io.emit('update_state', gameState);
    });

    socket.on('disconnect', () => {
        if (gameState.players[socket.id]) {
            delete gameState.players[socket.id];
            
            if (socket.id === gameState.hostId) {
                const remaining = Object.keys(gameState.players);
                if (remaining.length > 0) gameState.hostId = remaining[0]; 
                else { gameState.isStarted = false; gameState.turnOrder = []; gameState.phase = 'LOBBY'; }
            }

            if (gameState.isStarted && gameState.phase !== 'END_GAME') checkWinCondition();
            if (gameState.phase === 'END_GAME') checkRestartGame();

            io.emit('update_state', gameState);
        }
    });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`🚀 Server đang chạy tại cổng ${PORT}`));
