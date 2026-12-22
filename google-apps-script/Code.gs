/**
 * ===================================================
 * Code.gs : API ฐานข้อมูลออนไลน์ของชมรมซ่อมคอม IT
 * ใช้ Google Sheet เป็นฐานข้อมูล และรับ/ส่งข้อมูลกับเว็บเป็น JSON
 *
 * วิธีใช้: เปิด Google Sheet > ส่วนขยาย > Apps Script > วางโค้ดนี้
 *          แล้ว "การทำให้ใช้งานได้" เป็น "เว็บแอป" (ดูคู่มือ README)
 * ===================================================
 */

// ชื่อชีตที่เก็บข้อมูลสมาชิก
const SHEET_NAME = 'members';

// หัวคอลัมน์ (ต้องตรงกับฟิลด์ใน members.json)
const HEADERS = ['id', 'studentId', 'fullName', 'faculty', 'phone', 'email', 'position', 'status', 'joinedDate'];

// ----- รับคำขอแบบ GET: อ่านข้อมูลทั้งหมด -----
// ตัวอย่าง: https://script.google.com/macros/s/xxxx/exec?action=list
function doGet(e) {
  const action = (e && e.parameter && e.parameter.action) || 'list';
  return handleRequest_(action, {});
}

// ----- รับคำขอแบบ POST: เพิ่ม / แก้ไข / ลบ / นำเข้าทั้งหมด -----
// body เป็น JSON เช่น {"action":"create","data":{...}}
function doPost(e) {
  let body = {};
  try {
    body = JSON.parse(e.postData.contents);
  } catch (err) {
    return jsonOutput_({ ok: false, error: 'ข้อมูลที่ส่งมาไม่ใช่ JSON' });
  }
  return handleRequest_(body.action, body);
}

// ----- แยกการทำงานตาม action -----
function handleRequest_(action, body) {
  // ล็อกไว้ ป้องกันหลายคนแก้ข้อมูลพร้อมกันแล้วข้อมูลชนกัน
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    switch (action) {
      case 'list':       return jsonOutput_({ ok: true, data: readAll_() });
      case 'create':     return jsonOutput_(createMember_(body.data));
      case 'update':     return jsonOutput_(updateMember_(body.id, body.data));
      case 'delete':     return jsonOutput_(deleteMember_(body.id));
      case 'deleteMany': return jsonOutput_(deleteMany_(body.ids));
      case 'replaceAll': return jsonOutput_(replaceAll_(body.data));
      default:           return jsonOutput_({ ok: false, error: 'ไม่รู้จัก action: ' + action });
    }
  } catch (err) {
    return jsonOutput_({ ok: false, error: err.message });
  } finally {
    lock.releaseLock();
  }
}

// ===================================================
// ฟังก์ชันจัดการข้อมูลในชีต
// ===================================================

// เปิดชีต ถ้ายังไม่มีให้สร้างพร้อมหัวคอลัมน์
function getSheet_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) sheet = ss.insertSheet(SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold');
    sheet.setFrozenRows(1);
  }
  // ตั้งทุกช่องเป็นข้อความ กันเลข 0 หน้าเบอร์โทรหาย และกันวันที่ถูกแปลงรูปแบบ
  sheet.getRange(1, 1, sheet.getMaxRows(), HEADERS.length).setNumberFormat('@');
  return sheet;
}

// อ่านข้อมูลทุกแถว แปลงเป็น array ของ object
function readAll_() {
  const sheet = getSheet_();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  const rows = sheet.getRange(2, 1, lastRow - 1, HEADERS.length).getDisplayValues();
  return rows
    .filter(r => r[0] !== '')
    .map(r => {
      const obj = {};
      HEADERS.forEach((h, i) => obj[h] = String(r[i]));
      return obj;
    });
}

// แปลง object เป็นแถว ตามลำดับหัวคอลัมน์
function toRow_(m) {
  return HEADERS.map(h => String(m[h] == null ? '' : m[h]).trim());
}

// ตรวจข้อมูลให้ครบ
function checkData_(data) {
  if (!data) throw new Error('ไม่มีข้อมูล');
  HEADERS.slice(1).forEach(h => {
    if (!data[h] || String(data[h]).trim() === '') throw new Error('กรอกข้อมูลไม่ครบ: ' + h);
  });
}

// หาแถวจาก id (คืนเลขแถวในชีต หรือ -1 ถ้าไม่พบ)
function findRow_(id) {
  const sheet = getSheet_();
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return -1;
  const ids = sheet.getRange(2, 1, lastRow - 1, 1).getDisplayValues();
  for (let i = 0; i < ids.length; i++) {
    if (ids[i][0] === String(id)) return i + 2;
  }
  return -1;
}

// ตรวจรหัสนักศึกษาซ้ำ (ไม่นับคนที่มี id = excludeId)
function isDuplicate_(studentId, excludeId) {
  return readAll_().some(m => m.studentId === String(studentId).trim() && m.id !== String(excludeId));
}

// เพิ่มสมาชิก
function createMember_(data) {
  checkData_(data);
  if (isDuplicate_(data.studentId, null)) return { ok: false, error: 'รหัสนักศึกษานี้มีอยู่ในระบบแล้ว' };
  const member = Object.assign({}, data, { id: String(data.id || Date.now()) });
  getSheet_().appendRow(toRow_(member));
  return { ok: true, data: member };
}

// แก้ไขสมาชิก
function updateMember_(id, data) {
  checkData_(data);
  const row = findRow_(id);
  if (row === -1) return { ok: false, error: 'ไม่พบสมาชิกที่ต้องการแก้ไข' };
  if (isDuplicate_(data.studentId, id)) return { ok: false, error: 'รหัสนักศึกษานี้ซ้ำกับสมาชิกคนอื่น' };
  const member = Object.assign({}, data, { id: String(id) });
  getSheet_().getRange(row, 1, 1, HEADERS.length).setValues([toRow_(member)]);
  return { ok: true, data: member };
}

// ลบสมาชิก
function deleteMember_(id) {
  const row = findRow_(id);
  if (row === -1) return { ok: false, error: 'ไม่พบสมาชิกที่ต้องการลบ' };
  getSheet_().deleteRow(row);
  return { ok: true, id: String(id) };
}

// ลบหลายคนพร้อมกัน: ids เป็น array ของ id
function deleteMany_(ids) {
  if (!Array.isArray(ids) || ids.length === 0) return { ok: false, error: 'ไม่ได้เลือกสมาชิกที่จะลบ' };
  const rows = ids.map(id => findRow_(id)).filter(r => r !== -1);
  // ลบจากแถวล่างขึ้นบน เพื่อไม่ให้เลขแถวเลื่อนผิด
  rows.sort((a, b) => b - a).forEach(r => getSheet_().deleteRow(r));
  return { ok: true, deleted: rows.length };
}

// นำเข้าทั้งหมด (ใช้ตอน Import JSON): ล้างข้อมูลเดิมแล้วเขียนใหม่
function replaceAll_(list) {
  if (!Array.isArray(list)) return { ok: false, error: 'ข้อมูลต้องเป็น array' };
  const seen = {};
  list.forEach(m => {
    checkData_(m);
    if (seen[m.studentId]) throw new Error('มีรหัสนักศึกษาซ้ำในไฟล์: ' + m.studentId);
    seen[m.studentId] = true;
  });
  const sheet = getSheet_();
  if (sheet.getLastRow() > 1) sheet.getRange(2, 1, sheet.getLastRow() - 1, HEADERS.length).clearContent();
  const data = list.map((m, i) => Object.assign({}, m, { id: String(m.id || (Date.now() + i)) }));
  if (data.length) sheet.getRange(2, 1, data.length, HEADERS.length).setValues(data.map(toRow_));
  return { ok: true, data: data };
}

// ส่งผลลัพธ์กลับเป็น JSON
function jsonOutput_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// ----- (ไม่บังคับ) กดรันฟังก์ชันนี้ 1 ครั้ง เพื่อสร้างชีตและหัวคอลัมน์ -----
function setup() {
  getSheet_();
  Logger.log('สร้างชีต "' + SHEET_NAME + '" เรียบร้อย');
}
