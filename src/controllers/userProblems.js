const Problem = require('../models/problems');
const Submission = require('../models/submission');
const User = require('../models/user');
const SolutionVideo = require('../models/solutionVideo');
const {
  getLanguageById,
  submitBatch,
  submitToken,
} = require('../utils/problemUtility');

const createProblem = async (req, res) => {
  try {
    const {
      title,
      description,
      difficulty,
      tags,
      visibleTestCases,
      hiddenTestCases,
      starterCode,
      referenceSolution,
    } = req.body;

    // before saving the question we will have to verify that if the solution is even valid for that set of inputs and outputs , so we will be sending the code, lang , input and output to judge0 to verify it
    for (const { language, completeCode } of referenceSolution) {
      const languageId = getLanguageById(language);

      if (!languageId) {
        return res.status(400).json({
          message: `Unsupported language: ${language}`,
        });
      }

      const submissions = visibleTestCases.map((testCase) => ({
        source_code: completeCode,
        language_id: languageId,
        stdin: testCase.input,
        expected_output: testCase.output,
      }));

      const submitResult = await submitBatch(submissions);
      // this submitResult will be a array of token...
      // it is a 2 way process to get the final verdict of the solution
      // fisrt we make a batch submission to judge0(submissions) -> it returns us a array of token
      // now again we have to make a get request with the token to get the final verdict

      /*
      submitResult is like :
      [
          {
            "token": "db54881d-bcf5-4c7b-a2e3-d33fe7e25de7"
          },
          {
          "token": "ecc52a9b-ea80-4a00-ad50-4ab6cc3bb2a1"
          },
          {
          "token": "1b35ec3b-5776-48ef-b646-d5522bdeb2cc"
          }
      ]
      */
      const resultToken = submitResult.map((result) => result.token);

      const testResult = await submitToken(resultToken);
      // now the testresult can be 3 or more than 3 , if it is 3 then it is correct else , send wrong status , the document should have the correct solution

      for (const test of testResult) {
        if (test.status_id !== 3) {
          return res.status(400).json({
            message: `${language} reference solution failed on visible test cases.`,
            error: test,
          });
        }
      }
    }

    // now if all the language and complete code are checked , now add the problem in the database
    const problem = await Problem.create({
      title,
      description,
      difficulty,
      tags,
      visibleTestCases,
      hiddenTestCases,
      starterCode,
      referenceSolution,
      problemCreator: req.user._id,
    });
    res.status(201).json({
      message: 'Problem created successfully.',
      problem,
    });
  } catch (error) {
    res.status(500).json({
      message: 'Failed to create problem.',
      error: error.message,
    });
  }
};

const updateProblem = async (req, res) => {
  // we will take the id , and update the whole document and also test if the preference solution and the test cases run ok
  const { id } = req.params;

  try {
    if (!id) {
      return res.status(400).send('Missing Id...');
    }

    const {
      title,
      description,
      difficulty,
      tags,
      visibleTestCases,
      hiddenTestCases,
      starterCode,
      referenceSolution,
    } = req.body;

    // the problem has to be present in the database
    const DSAProblem = await Problem.findById(id);
    if (!DSAProblem) {
      return res.status(404).send('Problem not found');
    }

    if (
      !Array.isArray(referenceSolution) ||
      !Array.isArray(visibleTestCases) ||
      referenceSolution.length === 0 ||
      visibleTestCases.length === 0
    ) {
      return res
        .status(400)
        .send(
          'referenceSolution and visibleTestCases are required and cannot be empty',
        );
    }
    // then again same as the createproblem checks if the referecesolution is correct
    for (const { language, completeCode } of referenceSolution) {
      const languageId = getLanguageById(language);

      if (!languageId) {
        return res.status(400).json({
          message: `Unsupported language: ${language}`,
        });
      }
      // making a array of objects
      const submissions = visibleTestCases.map((testCase) => ({
        source_code: completeCode,
        language_id: languageId,
        stdin: testCase.input,
        expected_output: testCase.output,
      }));

      const submitResult = await submitBatch(submissions);
      const resultToken = submitResult.map((result) => result.token);
      const testResult = await submitToken(resultToken);

      // the updated problem should pass in the visible testcases or else return error
      // the user has given a wrong solution for the given solution

      for (const test of testResult) {
        if (test.status_id !== 3) {
          return res.status(400).json({
            message: `${language} reference solution failed on visible test cases.`,
            error: test,
          });
        }
      }
    }
    // if the code reaches here that means there is no problem in the solution

    const newProblem = await Problem.findByIdAndUpdate(
      id,
      { ...req.body }, // update these fields
      { runValidators: true, returnDocument: 'after' }, // new: true old method
    );
    // normally in update operation the validators are not run by themselves so we have to make the runvalidators true ,and the new: true , tells to return the updated document not the previous one

    res.status(200).send(newProblem);
  } catch (error) {
    res.status(500).send('Error: ' + error.message);
  }
};

const deleteProblem = async (req, res) => {
  const { id } = req.params;

  try {
    if (!id) {
      return res.status(400).send('Missing Id...');
    }

    const problem = await Problem.findById(id);
    if (!problem) {
      return res.status(404).json({
        success: false,
        message: 'Problem not found',
      });
    }
    //Delete all submissions associated with this problem
    const deletedSubmissions = await Submission.deleteMany({
      problemId: problem._id,
    });

    //Delete all video records associated with this problem
    const deletedVideos = await SolutionVideo.deleteMany({
      problemId: problem._id,
    });

    //Remove this problem ID from every user's solved list
    const updatedUsers = await User.updateMany(
      { problemSolved: problem._id },
      {
        $pull: {
          problemSolved: problem._id,
        },
      },
    );
    const deletedProblem = await Problem.findByIdAndDelete(id);

    return res.status(200).json({
      success: true,
      message: 'Problem and associated records deleted successfully',

      deletedData: {
        submissions: deletedSubmissions.deletedCount,
        videos: deletedVideos.deletedCount,
        usersUpdated: updatedUsers.modifiedCount,
      },
    });
  } catch (error) {
    console.error('Delete Problem Error:', error);

    return res.status(500).json({
      success: false,
      message: 'Internal Server Error',
    });
  }
};

const getProblemById = async (req, res) => {
  const { id } = req.params;

  try {
    if (!id) {
      return res.status(400).send('Missing Id...');
    }

    const getProblem = await Problem.findById(id).select(
      'title description difficulty tags visibleTestCases starterCode referenceSolution _id',
    );

    if (!getProblem) {
      return res.status(404).send('Problem not Available...');
    }
    const videos = await SolutionVideo.findOne({ problemId: id });

    // Convert the Mongoose document to a plain JavaScript object, to add extra fields to it, because we technically can add extra fields to a mongoose document, but depends on the express parser and the way it is implemented, so to be safe we will convert it to a plain object and then add the extra fields to it
    const responseProblem = getProblem.toObject();

    // Add the video information to the response problem
    if (videos) {
      responseProblem.secureUrl = videos.secureUrl;
      responseProblem.cloudinaryPublicId = videos.cloudinaryPublicId;
      responseProblem.thumbnailUrl = videos.thumbnailUrl;
      responseProblem.duration = videos.duration;
    }

    return res.status(200).send(responseProblem);
  } catch (error) {
    console.error(error);
    res.status(404).send('Error : ' + error.message);
  }
};

const getProblemByIdForAdmin = async (req, res) => {
  const { id } = req.params;

  try {
    if (!id) {
      return res.status(400).json({ message: 'Missing problem id' });
    }

    const problem = await Problem.findById(id).lean();
    if (!problem) {
      return res.status(404).json({ message: 'Problem not found' });
    }

    return res.status(200).json(problem);
  } catch (error) {
    console.error('Admin Get Problem Error:', error);
    return res.status(500).json({ message: 'Error: ' + error.message });
  }
};

const getAllProblem = async (req, res) => {
  try {
    // lean is used to return a plain JavaScript object instead of a Mongoose document, which can improve performance and reduce memory usage when you don't need the full functionality of a Mongoose document.
    const getProblem = await Problem.find({})
      .select('_id title difficulty tags')
      .lean();
    // because the retured thing will be an array
    if (getProblem.length == 0) {
      return res.status(404).send('Problem not Available...');
    }
    return res.status(200).json({
      getProblem,
    });
  } catch (err) {
    console.error(err);

    return res.status(500).json({
      message: 'Internal Server Error',
    });
  }
};

const getAllSolvedProblem = async (req, res) => {
  try {
    const user1 = await User.findById(req.user._id)
      .select('problemSolved')
      .populate({
        path: 'problemSolved',
        select: 'title difficulty tags',
      })
      .lean();
    // we are sending the problemSolved array of the user which contains the problems solved by the user, that's why no need of .json() because it is already a plain object and we are sending the whole array of problems solved by the user
    res.status(200).send(user1.problemSolved);
  } catch (err) {
    res.status(500).send('Server Error...');
  }
};

const submittedproblem = async (req, res) => {
  try {
    const userId = req.user._id;
    const problemId = req.params.pid;

    // this is why we made a composite index on userId and problemId in the submission model , so that we can query the submissions of a particular user for a particular problem
    const ans = await Submission.find({ userId, problemId })
      .select(
        'status language runtime memory createdAt testCasesPassed testCasesTotal code errorMessage',
      )
      .sort({ createdAt: -1 }) // sort by createdAt in descending order to get the latest submission first
      .lean();
    return res.status(200).json({
      submissions: ans,
    });
  } catch (error) {
    return res.status(500).send('Internal Server Error!!!');
  }
};

module.exports = {
  createProblem,
  updateProblem,
  deleteProblem,
  getProblemById,
  getAllProblem,
  getAllSolvedProblem,
  submittedproblem,
  getProblemByIdForAdmin,
};
