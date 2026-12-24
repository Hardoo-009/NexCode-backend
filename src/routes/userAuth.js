const express = require('express');
const AuthRouter = express.Router();
const userMiddleware = require('../middleware/userMiddleware');
const adminMiddleware = require('../middleware/adminMiddleware');
const {
  register,
  login,
  logout,
  adminRegister,
  deleteProfile,
  checkAuth,
  changePassword,
} = require('../controllers/userAuthenticate');
const {
  getUserProfile,
  getAvatarUploadSignature,
  saveUserAvatar,
  deleteUserAvatar,
  updateUserProfile,
} = require('../controllers/userProfile');
const {
  googleAuthStart,
  googleAuthCallback,
  githubAuthStart,
  githubAuthCallback,
} = require('../controllers/oauthController');

// OAuth routes
AuthRouter.get('/auth/google', googleAuthStart);
AuthRouter.get('/auth/google/callback', googleAuthCallback);
AuthRouter.get('/auth/github', githubAuthStart);
AuthRouter.get('/auth/github/callback', githubAuthCallback);

// normal registration -> role = user
AuthRouter.post('/register', register);
AuthRouter.post('/login', login);
AuthRouter.post('/logout', userMiddleware, logout);
// admin regististation can be done only by an admin itself , that is why another endpoint to make the admin register
AuthRouter.post('/admin/register', adminMiddleware, adminRegister);
AuthRouter.delete('/delete', userMiddleware, deleteProfile);
AuthRouter.get('/check', userMiddleware, checkAuth);
// AuthRouter.get('/getProfile', getProfile);
AuthRouter.get('/profile', userMiddleware, getUserProfile);
AuthRouter.get('/avatar/signature', userMiddleware, getAvatarUploadSignature);
AuthRouter.patch('/avatar', userMiddleware, saveUserAvatar);
AuthRouter.delete('/avatar', userMiddleware, deleteUserAvatar);
module.exports = AuthRouter;
AuthRouter.patch('/profile', userMiddleware, updateUserProfile);
AuthRouter.patch('/password', userMiddleware, changePassword);
