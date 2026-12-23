const axios = require('axios');

const JUDGE0_URL = process.env.JUDGE0_URL || 'https://ce.judge0.com';

const getJudge0Headers = () => {
  const headers = { 'Content-Type': 'application/json' };
  if (process.env.JUDGE0_API_KEY) {
    headers['X-Auth-Token'] = process.env.JUDGE0_API_KEY;
  }
  return headers;
};

const getLanguageById = (lang) => {
  const normalized = String(lang || '')
    .trim()
    .toLowerCase();
  const language = {
    cpp: 54,
    'c++': 54,
    java: 62,
    javascript: 102,
    js: 102,
  };
  return language[normalized];
};

const toBase64 = (value) => {
  if (value === null || value === undefined) return value;
  return Buffer.from(String(value), 'utf8').toString('base64');
};

const fromBase64 = (value) => {
  if (!value) return value;
  return Buffer.from(value, 'base64').toString('utf8');
};

const submitBatch = async (submissions) => {
  const encodedSubmissions = submissions.map((sub) => ({
    ...sub,
    source_code: toBase64(sub.source_code),
    stdin: toBase64(sub.stdin),
    expected_output: toBase64(sub.expected_output),
  }));

  const options = {
    method: 'POST',
    url: `${JUDGE0_URL}/submissions/batch`,
    params: { base64_encoded: 'true' },
    headers: getJudge0Headers(),
    data: { submissions: encodedSubmissions },
  };

  try {
    const response = await axios.request(options);
    return response.data;
  } catch (error) {
    console.error(
      'Submission Error:',
      'code:',
      error.code,
      'status:',
      error.response?.status,
      'data:',
      error.response?.data,
      'message:',
      error.message,
    );
    throw new Error(
      error.response?.data?.error ||
        error.message ||
        'Judge0 submitBatch failed',
    );
  }
};

const waiting = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const submitToken = async (resultTokens) => {
  const tokenString = resultTokens.join(',');

  const options = {
    method: 'GET',
    url: `${JUDGE0_URL}/submissions/batch`,
    headers: getJudge0Headers(),
    params: {
      tokens: tokenString,
      base64_encoded: 'true',
      fields:
        'stdout,stderr,status_id,status,compile_output,message,time,memory',
    },
  };

  const MAX_TRIES = 15;
  for (let i = 0; i < MAX_TRIES; i++) {
    try {
      const response = await axios.request(options);
      const results = response.data.submissions;

      const isFinished = results.every((r) => r.status_id > 2);
      if (isFinished) {
        return results.map((r) => ({
          ...r,
          stdout: fromBase64(r.stdout),
          stderr: fromBase64(r.stderr),
          compile_output: fromBase64(r.compile_output),
          message: fromBase64(r.message),
        }));
      }

      console.log('Still processing... waiting 1 second');
      await waiting(1000);
    } catch (error) {
      console.error(
        'Polling Error:',
        'code:',
        error.code,
        'status:',
        error.response?.status,
        'data:',
        error.response?.data,
        'message:',
        error.message,
      );
      throw new Error(
        error.response?.data?.error || error.message || 'Judge0 polling failed',
      );
    }
  }

  throw new Error('Judge0 polling timed out after 15 attempts');
};

module.exports = { getLanguageById, submitBatch, submitToken };
