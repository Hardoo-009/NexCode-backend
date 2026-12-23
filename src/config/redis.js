const redis = require('redis');

const redisClient = redis.createClient({
  username: 'default',
  password: 'KxF4XxjPRIJad7yxydFbPLGC0TRdOqHC',
  socket: {
    host: 'basin-society-cocoa-67971.db.redis.io',
    port: 13586,
  },
});

module.exports = redisClient;

// const connect = async () => {
//     await redisClient.connect();
//     console.log('connected');
// };
// connect();
