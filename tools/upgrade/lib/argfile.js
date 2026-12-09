const fs = require('fs')
const path = require('path')

// A java @argfile: one quoted argument per line, forward slashes (backslash is
// an escape character inside quotes). Avoids Windows command-line length limits.
function writeArgFile (file, args) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, args.map(a => '"' + a.replace(/\\/g, '/').replace(/"/g, '\\"') + '"').join('\n') + '\n')
  return '@' + file
}

module.exports = { writeArgFile }
