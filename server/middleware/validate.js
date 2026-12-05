function validateMessage(req, res, next) {
  const { name, email, content, message, website, company_url } = req.body || {};

  // Allow honeypot spam submissions through so the route can silently accept & drop them
  if ((typeof website === 'string' && website.trim()) || (typeof company_url === 'string' && company_url.trim())) {
    return next();
  }

  const cleanName = String(name || '').trim();
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanBody = String(content || message || '').trim();

  if (cleanName.length < 2) {
    return res.status(400).json({ success: false, message: 'Please enter your name (at least 2 characters).' });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return res.status(400).json({ success: false, message: 'Please enter a valid email address.' });
  }
  if (cleanBody.length < 5) {
    return res.status(400).json({ success: false, message: 'Please enter a message describing your project or question.' });
  }
  return next();
}

module.exports = {
  validateMessage
};
