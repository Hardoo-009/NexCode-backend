const validate = require('../utils/validate');
const bcrypt = require('bcrypt');
const User = require('../models/user');
const jwt = require('jsonwebtoken');
const Submission = require('../models/submission');
const redisClient = require('../config/redis');
const cloudinary = require('cloudinary').v2;

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

const buildUserReply = (user) => ({
  _id: user._id,
  firstName: user.firstName,
  lastName: user.lastName || '',
  emailId: user.emailId,
  age: user.age ?? null,
  bio: user.bio || '',
  githubUrl: user.githubUrl || '',
  linkedinUrl: user.linkedinUrl || '',
  role: user.role,
  avatarUrl: user.avatarUrl || '',
  hasPassword: Boolean(user.password),
  authProviders: Array.isArray(user.authProviders)
    ? user.authProviders
    : ['local'],
});

// register -> during the registration the user will get a jwt
const register = async (req, res) => {
  try {
    validate(req.body);
    const { firstName, emailId, password } = req.body;
    const hashedPassword = await bcrypt.hash(password, 10);
    // make the user in the database then make the jwt and send it via cookie
    const user = await User.create({
      firstName,
      lastName: req.body.lastName,
      emailId,
      password: hashedPassword,
      role: 'user',
    });
    const token = jwt.sign(
      { _id: user._id, emailId: emailId, role: 'user' },
      process.env.SECRET_KEY,
      {
        expiresIn: 60 * 60,
      },
    );
    res.cookie('token', token, {
      httpOnly: true, //
      secure: true,
      sameSite: 'None',
      maxAge: 60 * 60 * 1000,
    });
    const reply = buildUserReply(user);
    return res.status(201).json({
      user: reply,
      message: 'User registered successfully',
    });
  } catch (error) {
    return res.status(400).send('Error Occured ' + error);
  }
};

const login = async (req, res) => {
  try {
    const { emailId, password } = req.body;
    if (!emailId) throw new Error('Invalid Credentials');
    if (!password) throw new Error('Invalid Credentials');
    // find the user if it exists
    const normalizedEmail = String(emailId).trim().toLowerCase();
    const user = await User.findOne({ emailId: normalizedEmail });
    if (!user) throw new Error('Invalid Credentials');
    if (!user.password) {
      return res.status(400).json({
        message:
          'This account uses Google or GitHub sign-in. Please continue with your provider.',
      });
    }

    //compared the password
    const match = await bcrypt.compare(password, user.password);
    if (!match) throw new Error('Invalid Credentials');
    // maybe the user is logging in with his created account so again make a jwt token and send it
    const token = jwt.sign(
      { _id: user._id, emailId: normalizedEmail, role: user.role },
      process.env.SECRET_KEY,
      {
        expiresIn: 60 * 60,
      },
    );
    res.cookie('token', token, {
      httpOnly: true,
      secure: true,
      sameSite: 'None',
      maxAge: 60 * 60 * 1000,
    });
    const reply = buildUserReply(user);
    return res.status(200).json({
      user: reply,
      message: 'User logged in successfully',
    });
  } catch (error) {
    return res.status(401).send('Error : ' + error.message);
  }
};

const logout = async (req, res) => {
  try {
    const { token } = req.cookies;
    // block the token inside redis
    await redisClient.set(`token:${token}`, 'blocked');
    // have to add the expiry time , which is present in the payload of the token
    const payload = jwt.decode(token);

    if (!payload || !payload.exp) {
      return res.status(400).send('Invalid token.');
    }

    await redisClient.expireAt(`token:${token}`, payload.exp);
    // now we have to remove the jwt present in the browser
    res.clearCookie('token', {
      httpOnly: true,
      secure: true,
      sameSite: 'None',
    });
    return res.status(200).send('Logged out successfully.');
  } catch (error) {
    return res.status(500).send('Logout failed.');
  }
};
// admin has the power of making a admin as well as a normal user
const adminRegister = async (req, res) => {
  try {
    // actually now the admin is being created , after going through the middleware and checking the token if that was from the admin or not , then only the admin can create another admin
    validate(req.body);
    const { firstName, emailId, password } = req.body;
    req.body.password = await bcrypt.hash(password, 10);
    // make the user in the database then make the jwt and send it via cookie
    const user = await User.create(req.body);
    return res.status(201).send('Admin registered successfully');
  } catch (error) {
    return res.status(400).send('Error Occured ' + error);
  }
};

const changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;

    //Only validate newPassword up front (don't reject missing currentPassword yet!)
    if (!newPassword || String(newPassword).length < 8) {
      return res.status(400).json({
        message: 'New password must be at least 8 characters long.',
      });
    }

    const user = await User.findById(req.user._id);
    if (!user) {
      return res.status(404).json({ message: 'User not found.' });
    }

    const isSettingFirstPassword = !user.password;

    //Only verify currentPassword if this user ALREADY has a password
    if (user.password) {
      if (!currentPassword) {
        return res.status(400).json({
          message: 'Current password is required.',
        });
      }

      if (currentPassword === newPassword) {
        return res.status(400).json({
          message: 'New password must be different from your current password.',
        });
      }

      const isMatch = await bcrypt.compare(currentPassword, user.password);
      if (!isMatch) {
        return res
          .status(400)
          .json({ message: 'Current password is incorrect.' });
      }
    }
    //If user.password is empty (Google/GitHub user), we skip straight to here!

    user.password = await bcrypt.hash(newPassword, 10);

    //Record that this account now also supports 'local' (email + password) login
    if (!Array.isArray(user.authProviders)) {
      user.authProviders = ['local'];
    } else if (!user.authProviders.includes('local')) {
      user.authProviders.push('local');
    }

    await user.save();

    //Redis old-token block + fresh JWT cookie
    const oldToken = req.cookies?.token;
    if (oldToken) {
      const payload = jwt.decode(oldToken);
      if (payload?.exp) {
        await redisClient.set(`token:${oldToken}`, 'blocked');
        await redisClient.expireAt(`token:${oldToken}`, payload.exp);
      }
    }

    const freshToken = jwt.sign(
      { _id: user._id, emailId: user.emailId, role: user.role },
      process.env.SECRET_KEY,
      { expiresIn: 60 * 60 },
    );

    res.cookie('token', freshToken, {
      httpOnly: true,
      secure: true,
      sameSite: 'None',
      maxAge: 60 * 60 * 1000,
    });

    return res.status(200).json({
      message: isSettingFirstPassword
        ? 'Password set successfully.'
        : 'Password updated successfully.',
      hasPassword: true,
      authProviders: user.authProviders,
    });
  } catch (error) {
    console.error('Change Password Error:', error);
    return res.status(500).json({ message: 'Failed to update password.' });
  }
};

const deleteProfile = async (req, res) => {
  try {
    const userId = req.user._id;
    const { password } = req.body || {};

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({ message: 'User not found.' });
    }

    // Verify password before permanently deleting the account
    if (user.password) {
      if (!password) {
        return res.status(400).json({
          message: 'Please enter your password to confirm account deletion.',
        });
      }
      const isMatch = await bcrypt.compare(password, user.password);
      if (!isMatch) {
        return res.status(400).json({ message: 'Incorrect password.' });
      }
    }

    // Clean up profile photo from Cloudinary if one exists
    if (user.avatarPublicId) {
      try {
        await cloudinary.uploader.destroy(user.avatarPublicId);
      } catch (cloudErr) {
        console.error('Cloudinary avatar cleanup failed:', cloudErr);
      }
    }

    // Delete user's submissions and user document
    await Submission.deleteMany({ userId });
    await User.findByIdAndDelete(userId);

    // Invalidate current JWT in Redis and clear browser cookie
    const token = req.cookies?.token;
    if (token) {
      const payload = jwt.decode(token);
      if (payload?.exp) {
        await redisClient.set(`token:${token}`, 'blocked');
        await redisClient.expireAt(`token:${token}`, payload.exp);
      }
    }

    res.clearCookie('token', {
      httpOnly: true,
      secure: true,
      sameSite: 'None',
    });

    return res.status(200).json({ message: 'Account deleted successfully.' });
  } catch (err) {
    console.error('Delete Account Error:', err);
    return res.status(500).json({ message: 'Internal Server Error.' });
  }
};

const checkAuth = (req, res) => {
  const reply = buildUserReply(req.user);
  res.status(200).json({
    user: reply,
    message: 'Valid user',
  });
};
module.exports = {
  register,
  login,
  logout,
  adminRegister,
  deleteProfile,
  checkAuth,
  changePassword,
};
