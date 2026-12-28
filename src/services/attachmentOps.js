const { toAttachmentRow } = require('./upload');

async function saveAttachments(conn, files, equipmentId) {
  const rows = [];
  for (const f of files || []) {
    const row = toAttachmentRow(f, equipmentId);
    const [ret] = await conn.query(
      'INSERT INTO attachments (equipment_id, original_name, disk_name, storage_path, mime_type, file_size) VALUES (?, ?, ?, ?, ?, ?)',
      [row.equipment_id, row.original_name, row.disk_name, row.storage_path, row.mime_type, row.file_size]
    );
    row.id = ret.insertId;
    rows.push(row);
  }
  return rows;
}

async function getOwnedAttachmentIds(conn, ids, ownerId) {
  if (!ids || !ids.length) return [];
  const [rows] = await conn.query(
    'SELECT a.id FROM attachments a JOIN equipment e ON e.id = a.equipment_id ' +
    'WHERE a.id IN (?) AND e.owner_id = ?',
    [ids, ownerId]
  );
  return rows.map(r => r.id);
}

/* 以下两个函数只删数据库记录并返回待清理的磁盘路径，由调用方在事务 commit 后调用 removeStoredFiles */
async function deleteAttachmentsByIds(conn, ids, ownerId) {
  const owned = await getOwnedAttachmentIds(conn, ids, ownerId);
  if (!owned.length) return [];
  const [rows] = await conn.query('SELECT id, storage_path FROM attachments WHERE id IN (?)', [owned]);
  await conn.query('DELETE FROM attachments WHERE id IN (?)', [owned]);
  return rows.map(r => r.storage_path);
}

async function deleteEquipmentFiles(conn, equipmentId) {
  const [rows] = await conn.query('SELECT storage_path FROM attachments WHERE equipment_id = ?', [equipmentId]);
  return rows.map(r => r.storage_path);
}

module.exports = { saveAttachments, getOwnedAttachmentIds, deleteAttachmentsByIds, deleteEquipmentFiles };
