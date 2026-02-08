const app = require('../server');

module.exports = async (req, res) => {
  try {
    // Ensure DB is seeded at least once per cold start
    if (!global.__bbSeeded) {
      global.__bbSeeded = true;
      const { seedIfNeeded } = require('../src/db');
      await seedIfNeeded();
    }

    return app(req, res);
  } catch (e) {
    console.error(e);
    res.statusCode = 500;
    return res.end('Server error');
  }
};
