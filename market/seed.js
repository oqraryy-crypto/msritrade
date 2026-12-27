// Add fake data:     node seed.js
// Remove it again:   node seed.js remove
// Run "node server.js" once before this, so the tables exist.
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(path.join(__dirname, 'market.db'));

// USNs starting 1MS00XX mark fake users
db.exec(`DELETE FROM listings WHERE seller_id IN (SELECT id FROM users WHERE usn LIKE '1MS00XX%');
         DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE usn LIKE '1MS00XX%');
         DELETE FROM users WHERE usn LIKE '1MS00XX%';`);
if (process.argv[2] === 'remove') { console.log('Fake data removed'); process.exit(); }

// name, branch, year, then items: title, price, category, description
const people = [
  ['Ananya (demo)', 'CSE', 2, [['Casio fx-991 calculator', 700, 'Electronics', 'Works perfectly, comes with cover.'], ['DSA book', 250, 'Books', 'Some highlighting in chapter 1. Only chapter 1.']]],
  ['Rahul (demo)', 'ISE', 3, [['Engineering Maths books', 350, 'Books', 'Set of two, pencil marks inside.'], ['Laptop stand', 400, 'Electronics', 'Foldable, barely used.']]],
  ['Sneha (demo)', 'Biotech', 2, [['Lab coat, size M', 200, 'Lab gear', 'Used one semester, washed.'], ['Study table lamp', 250, 'Hostel', 'LED with three brightness levels.']]],
  ['Arjun (demo)', 'Civil', 4, [['Gear cycle', 4500, 'Cycles', 'New brake pads.'], ['Mini drafter', 300, 'Lab gear', 'All screws tight, with bag.']]],
  ['Meera (demo)', 'ECE', 4, [['Arduino starter kit', 900, 'Electronics', 'Board, wires and sensors.'], ['Electric kettle', 500, 'Hostel', 'Has made a thousand bowls of Maggi.']]],
  ['Kiran (demo)', 'Mechanical', 2, [['First year notes', 0, 'Books', 'Free for any junior.'], ['Single mattress', 800, 'Hostel', 'Clean, pick up from hostel.']]]
];
const addUser = db.prepare('INSERT INTO users (usn,name,branch,year,phone,password,approved) VALUES (?,?,?,?,?,?,1)');
const addItem = db.prepare("INSERT INTO listings (seller_id,title,price,category,description,images) VALUES (?,?,?,?,?,'[]')");

people.forEach(([name, branch, year, items], i) => {
  // random password, so nobody can log in as a fake user
  const salt = crypto.randomBytes(16).toString('hex');
  const password = salt + ':' + crypto.randomBytes(32).toString('hex');
  const id = addUser.run('1MS00XX00' + (i + 1), name, branch, year, '900000000' + (i + 1), password).lastInsertRowid;
  for (const item of items) addItem.run(id, ...item);
});
console.log('Added 6 fake students and 12 items');
