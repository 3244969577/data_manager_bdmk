class AppError extends Error {
  constructor(code, message, status = 400, extra = null) {
    super(message);
    this.code = code;
    this.status = status;
    this.extra = extra;
  }
}

function ok(res, data = null, message = 'ok') {
  return res.json({ code: 0, message, data });
}

function fail(err, req, res, next) {
  if (err instanceof AppError) {
    return res.status(err.status).json({ code: err.code, message: err.message, data: err.extra });
  }
  if (err && err.name === 'MulterError') {
    const msg = err.code === 'LIMIT_FILE_SIZE' ? '上传文件超过大小限制' : '文件上传失败：' + err.message;
    return res.status(400).json({ code: 40001, message: msg, data: null });
  }
  if (err && err.code === 'ER_DUP_ENTRY') {
    return res.status(409).json({ code: 40901, message: '该名称或代码已存在', data: null });
  }
  if (err && err.code === 'ER_ROW_IS_REFERENCED_2') {
    return res.status(409).json({ code: 40901, message: '该条目已被设备引用，无法删除', data: null });
  }
  console.error('[ERROR]', err);
  return res.status(500).json({ code: 50001, message: '服务端异常：' + (err && err.message ? err.message : '未知错误'), data: null });
}

function asyncHandler(fn) {
  return function (req, res, next) {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

function notFound(req, res) {
  res.status(404).json({ code: 40401, message: '接口不存在：' + req.method + ' ' + req.originalUrl, data: null });
}

module.exports = { AppError, ok, fail, asyncHandler, notFound };
