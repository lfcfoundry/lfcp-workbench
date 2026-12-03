function hasCellFailure(eventText) {
  for (const line of String(eventText || '').split(/\r?\n/)) {
    try {
      const event = JSON.parse(line);
      if (event && event.cellOk === false) return true;
    } catch (_) {}
  }
  return false;
}

module.exports = { hasCellFailure };
