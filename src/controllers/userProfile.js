const cloudinary = require('cloudinary').v2;
const User = require('../models/user');
const Problem = require('../models/problems');
const Submission = require('../models/submission');

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

const parseTags = (rawTags) => {
  if (!rawTags) return [];
  if (Array.isArray(rawTags)) {
    return rawTags
      .flatMap((t) => String(t).split(','))
      .map((t) => t.trim().toLowerCase())
      .filter(Boolean);
  }
  return String(rawTags)
    .split(',')
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
};

const toDateKey = (date) => {
  const d = new Date(date);
  return d.toISOString().slice(0, 10);
};

const getUserProfile = async (req, res) => {
  try {
    const userId = req.user._id;

    const [user, allProblems, allSubmissions] = await Promise.all([
      User.findById(userId)
        .select(
          'firstName lastName emailId age bio githubUrl linkedinUrl role avatarUrl problemSolved createdAt',
        )
        .populate({
          path: 'problemSolved',
          select: '_id title difficulty tags',
        })
        .lean(),
      Problem.find({}).select('_id difficulty tags').lean(),
      Submission.find({ userId })
        .select(
          'problemId status language runtime memory testCasesPassed testCasesTotal code errorMessage createdAt',
        )
        .sort({ createdAt: -1 })
        .populate({
          path: 'problemId',
          select: '_id title difficulty tags',
        })
        .lean(),
    ]);

    if (!user) {
      return res.status(404).json({ message: 'User not found' });
    }

    const solvedProblems = (user.problemSolved || []).filter(Boolean);
    const solvedIdSet = new Set(solvedProblems.map((p) => String(p._id)));

    // 1. Difficulty & Topic totals vs solved
    const difficultyStats = {
      easy: { solved: 0, total: 0 },
      medium: { solved: 0, total: 0 },
      hard: { solved: 0, total: 0 },
    };
    const topicMap = new Map();

    for (const prob of allProblems) {
      const diff = String(prob.difficulty || '').toLowerCase();
      const isSolved = solvedIdSet.has(String(prob._id));

      if (difficultyStats[diff]) {
        difficultyStats[diff].total += 1;
        if (isSolved) difficultyStats[diff].solved += 1;
      }

      for (const tag of parseTags(prob.tags)) {
        if (!topicMap.has(tag)) {
          topicMap.set(tag, { tag, solved: 0, total: 0 });
        }
        const entry = topicMap.get(tag);
        entry.total += 1;
        if (isSolved) entry.solved += 1;
      }
    }

    const topicStats = Array.from(topicMap.values()).sort(
      (a, b) => b.solved - a.solved || b.total - a.total,
    );

    // 2. Language stats, acceptance rate, heatmap & 30-day activity
    const langMap = {
      cpp: { language: 'cpp', count: 0, accepted: 0 },
      java: { language: 'java', count: 0, accepted: 0 },
      javascript: { language: 'javascript', count: 0, accepted: 0 },
    };

    const dailyMap = new Map();
    const dailyAcceptedMap = new Map();
    let acceptedSubmissions = 0;

    const now = new Date();
    const oneYearAgo = new Date(now);
    oneYearAgo.setUTCDate(oneYearAgo.getUTCDate() - 364);
    oneYearAgo.setUTCHours(0, 0, 0, 0);

    for (const sub of allSubmissions) {
      const isAccepted = sub.status === 'accepted';
      if (isAccepted) acceptedSubmissions += 1;

      if (langMap[sub.language]) {
        langMap[sub.language].count += 1;
        if (isAccepted) langMap[sub.language].accepted += 1;
      }

      const subDate = new Date(sub.createdAt);
      if (subDate >= oneYearAgo) {
        const key = toDateKey(subDate);
        dailyMap.set(key, (dailyMap.get(key) || 0) + 1);
        if (isAccepted) {
          dailyAcceptedMap.set(key, (dailyAcceptedMap.get(key) || 0) + 1);
        }
      }
    }

    // 3. Calculate active days & streaks
    const activeDates = Array.from(dailyMap.keys()).sort();
    let longestStreak = 0;
    let runningStreak = 0;
    let prevTime = null;

    for (const dateStr of activeDates) {
      const curTime = new Date(`${dateStr}T00:00:00Z`).getTime();
      if (prevTime !== null && curTime - prevTime === 86400000) {
        runningStreak += 1;
      } else {
        runningStreak = 1;
      }
      if (runningStreak > longestStreak) longestStreak = runningStreak;
      prevTime = curTime;
    }

    let currentStreak = 0;
    const todayKey = toDateKey(now);
    const yesterdayDate = new Date(now);
    yesterdayDate.setUTCDate(yesterdayDate.getUTCDate() - 1);
    const yesterdayKey = toDateKey(yesterdayDate);

    let cursorDate = null;
    if (dailyMap.has(todayKey)) {
      cursorDate = new Date(`${todayKey}T00:00:00Z`);
    } else if (dailyMap.has(yesterdayKey)) {
      cursorDate = new Date(`${yesterdayKey}T00:00:00Z`);
    }

    while (cursorDate && dailyMap.has(toDateKey(cursorDate))) {
      currentStreak += 1;
      cursorDate.setUTCDate(cursorDate.getUTCDate() - 1);
    }

    // 4. Build exact 30-day series for Recharts
    const activity30Days = [];
    for (let i = 29; i >= 0; i--) {
      const d = new Date(now);
      d.setUTCDate(d.getUTCDate() - i);
      const key = toDateKey(d);
      const label = d.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
      });
      activity30Days.push({
        date: key,
        label,
        total: dailyMap.get(key) || 0,
        accepted: dailyAcceptedMap.get(key) || 0,
      });
    }

    const totalSubmissions = allSubmissions.length;
    const acceptanceRate =
      totalSubmissions > 0
        ? Number(((acceptedSubmissions / totalSubmissions) * 100).toFixed(1))
        : 0;

    const totalLastYear = Array.from(dailyMap.values()).reduce(
      (sum, n) => sum + n,
      0,
    );

    const recentSubmissions = allSubmissions.slice(0, 20).map((sub) => ({
      _id: sub._id,
      status: sub.status,
      language: sub.language,
      runtime: sub.runtime,
      memory: sub.memory,
      testCasesPassed: sub.testCasesPassed,
      testCasesTotal: sub.testCasesTotal,
      code: sub.code,
      errorMessage: sub.errorMessage,
      createdAt: sub.createdAt,
      problem: sub.problemId
        ? {
            _id: sub.problemId._id,
            title: sub.problemId.title,
            difficulty: sub.problemId.difficulty,
          }
        : null,
    }));

    return res.status(200).json({
      user: {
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
        createdAt: user.createdAt,
      },
      overview: {
        totalProblems: allProblems.length,
        totalSolved: solvedProblems.length,
        totalSubmissions,
        acceptedSubmissions,
        acceptanceRate,
      },
      difficultyStats,
      topicStats,
      languageStats: Object.values(langMap),
      heatmap: {
        dailyCounts: Array.from(dailyMap.entries()).map(([date, count]) => ({
          date,
          count,
        })),
        currentStreak,
        longestStreak,
        activeDays: activeDates.length,
        totalLastYear,
      },
      activity30Days,
      recentSubmissions,
      solvedProblems,
    });
  } catch (error) {
    console.error('Get User Profile Error:', error);
    return res.status(500).json({ message: 'Failed to load profile stats' });
  }
};

const getAvatarUploadSignature = async (req, res) => {
  try {
    const userId = String(req.user._id);
    const timestamp = Math.round(Date.now() / 1000);
    const folder = 'nexcode/avatars';
    const public_id = `avatar_${userId}`;

    const paramsToSign = {
      timestamp,
      folder,
      public_id,
      overwrite: true,
      invalidate: true,
    };

    const signature = cloudinary.utils.api_sign_request(
      paramsToSign,
      process.env.CLOUDINARY_API_SECRET,
    );

    return res.status(200).json({
      signature,
      timestamp,
      folder,
      public_id,
      overwrite: true,
      invalidate: true,
      api_key: process.env.CLOUDINARY_API_KEY,
      cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
      upload_url: `https://api.cloudinary.com/v1_1/${process.env.CLOUDINARY_CLOUD_NAME}/image/upload`,
    });
  } catch (error) {
    console.error('Avatar Signature Error:', error);
    return res
      .status(500)
      .json({ message: 'Failed to generate avatar upload signature' });
  }
};

const saveUserAvatar = async (req, res) => {
  try {
    const { secureUrl, publicId } = req.body;
    if (
      typeof secureUrl !== 'string' ||
      !secureUrl.startsWith('https://res.cloudinary.com/')
    ) {
      return res.status(400).json({ message: 'Invalid Cloudinary image URL' });
    }

    // Apply face-centered 256x256 auto-format/quality optimization on delivery
    const optimizedUrl = secureUrl.replace(
      '/upload/',
      '/upload/c_fill,g_face,w_256,h_256,q_auto,f_auto/',
    );

    const updated = await User.findByIdAndUpdate(
      req.user._id,
      {
        avatarUrl: optimizedUrl,
        avatarPublicId: String(publicId || ''),
      },
      { new: true },
    ).select('avatarUrl');

    return res.status(200).json({
      message: 'Profile picture updated',
      avatarUrl: updated.avatarUrl,
    });
  } catch (error) {
    console.error('Save Avatar Error:', error);
    return res.status(500).json({ message: 'Failed to save profile picture' });
  }
};

const deleteUserAvatar = async (req, res) => {
  try {
    const user = await User.findById(req.user._id).select('avatarPublicId');
    if (user?.avatarPublicId) {
      await cloudinary.uploader.destroy(user.avatarPublicId);
    }

    await User.findByIdAndUpdate(req.user._id, {
      avatarUrl: '',
      avatarPublicId: '',
    });

    return res.status(200).json({
      message: 'Profile picture removed',
      avatarUrl: '',
    });
  } catch (error) {
    console.error('Delete Avatar Error:', error);
    return res
      .status(500)
      .json({ message: 'Failed to remove profile picture' });
  }
};

const isValidHttpUrl = (value) => {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
};

const updateUserProfile = async (req, res) => {
  try {
    const { firstName, lastName, age, bio, githubUrl, linkedinUrl } = req.body;

    const cleanFirstName = String(firstName || '').trim();
    if (cleanFirstName.length < 3 || cleanFirstName.length > 30) {
      return res.status(400).json({
        message: 'First name must be between 3 and 30 characters.',
      });
    }

    const cleanLastName = String(lastName ?? '').trim();
    if (cleanLastName.length > 30) {
      return res.status(400).json({
        message: 'Last name cannot exceed 30 characters.',
      });
    }

    const cleanBio = String(bio ?? '').trim();
    if (cleanBio.length > 160) {
      return res.status(400).json({
        message: 'Bio cannot exceed 160 characters.',
      });
    }

    const cleanGithub = String(githubUrl ?? '').trim();
    if (cleanGithub && !isValidHttpUrl(cleanGithub)) {
      return res.status(400).json({
        message: 'GitHub URL must start with https:// or http://',
      });
    }

    const cleanLinkedin = String(linkedinUrl ?? '').trim();
    if (cleanLinkedin && !isValidHttpUrl(cleanLinkedin)) {
      return res.status(400).json({
        message: 'LinkedIn URL must start with https:// or http://',
      });
    }

    const setFields = {
      firstName: cleanFirstName,
      lastName: cleanLastName,
      bio: cleanBio,
      githubUrl: cleanGithub,
      linkedinUrl: cleanLinkedin,
    };
    const unsetFields = {};

    if (age === '' || age === null || age === undefined) {
      unsetFields.age = 1;
    } else {
      const parsedAge = Number(age);
      if (!Number.isInteger(parsedAge) || parsedAge < 6 || parsedAge > 80) {
        return res.status(400).json({
          message: 'Age must be a whole number between 6 and 80.',
        });
      }
      setFields.age = parsedAge;
    }

    const updateQuery =
      Object.keys(unsetFields).length > 0
        ? { $set: setFields, $unset: unsetFields }
        : { $set: setFields };

    const updatedUser = await User.findByIdAndUpdate(
      req.user._id,
      updateQuery,
      { returnDocument: 'after', runValidators: true },
    )
      .select(
        '_id firstName lastName emailId age bio githubUrl linkedinUrl role avatarUrl',
      )
      .lean();

    if (!updatedUser) {
      return res.status(404).json({ message: 'User not found' });
    }

    return res.status(200).json({
      message: 'Profile updated successfully',
      user: {
        _id: updatedUser._id,
        firstName: updatedUser.firstName,
        lastName: updatedUser.lastName || '',
        emailId: updatedUser.emailId,
        age: updatedUser.age ?? null,
        bio: updatedUser.bio || '',
        githubUrl: updatedUser.githubUrl || '',
        linkedinUrl: updatedUser.linkedinUrl || '',
        role: updatedUser.role,
        avatarUrl: updatedUser.avatarUrl || '',
      },
    });
  } catch (error) {
    console.error('Update Profile Error:', error);
    return res.status(500).json({ message: 'Failed to update profile' });
  }
};

module.exports = {
  getUserProfile,
  getAvatarUploadSignature,
  saveUserAvatar,
  deleteUserAvatar,
  updateUserProfile,
};
