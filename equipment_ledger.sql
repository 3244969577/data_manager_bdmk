-- ============================================================
-- 防冲办公室 · 购置设备管理台账系统（前后端分离版）初始化脚本
-- MySQL 8.0 / InnoDB / utf8mb4
-- 连接配置见 .env，数据库：equipment_ledger
-- 推荐导入：npm run db:init（UTF-8 安全）；清空数据仅保留 admin：npm run db:clean -- --yes
-- 数据隔离：所有台账数据按 users.id（owner_id）隔离，账号之间不互通
-- 密码哈希：Node.js 内置 crypto.scrypt，格式 scrypt$<salt_hex>$<hash_hex>
-- ============================================================

CREATE DATABASE IF NOT EXISTS equipment_ledger
  DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;
USE equipment_ledger;
SET NAMES utf8mb4;

-- 1. 用户表
CREATE TABLE IF NOT EXISTS users (
  id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  username      VARCHAR(50)  NOT NULL COMMENT '登录账号',
  password_hash VARCHAR(255) NOT NULL COMMENT 'scrypt 哈希，格式 scrypt$salt$hash',
  display_name  VARCHAR(50)  NOT NULL DEFAULT '',
  role          ENUM('admin','user') NOT NULL DEFAULT 'user' COMMENT 'admin管理员 user普通用户',
  status        TINYINT      NOT NULL DEFAULT 1 COMMENT '1启用 0禁用',
  last_login_at DATETIME     NULL COMMENT '最后登录时间',
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_username (username)
) ENGINE=InnoDB COMMENT='登录用户';

-- 2. 设备系统字典（全局固定四类）
CREATE TABLE IF NOT EXISTS model_systems (
  id          VARCHAR(10) NOT NULL PRIMARY KEY COMMENT 'wz微震 yl应力 zj钻机 qt其他',
  name        VARCHAR(50) NOT NULL,
  all_label   VARCHAR(50) NOT NULL,
  other_label VARCHAR(50) NOT NULL,
  sort_no     INT         NOT NULL DEFAULT 0
) ENGINE=InnoDB COMMENT='设备系统分类';

-- 3. 侧栏分类表（每个账号独立，同账号同系统内不重名）
CREATE TABLE IF NOT EXISTS model_categories (
  id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  owner_id      BIGINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '所属账号ID',
  system_id     VARCHAR(10)  NOT NULL,
  category_code VARCHAR(100) NOT NULL COMMENT '分类代码，如 SOS、未分类',
  label         VARCHAR(100) NOT NULL COMMENT '侧栏显示名称',
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uk_owner_sys_cat (owner_id, system_id, category_code),
  CONSTRAINT fk_cat_owner FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_cat_system FOREIGN KEY (system_id) REFERENCES model_systems(id)
) ENGINE=InnoDB COMMENT='侧边栏型号分类（账号隔离）';

-- 4. 型号目录（每个账号独立）
CREATE TABLE IF NOT EXISTS model_catalog (
  id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  owner_id    BIGINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '所属账号ID',
  code        VARCHAR(100) NOT NULL COMMENT '型号代码，如 SOS-1，用于精确/最长前缀匹配',
  label       VARCHAR(100) NOT NULL COMMENT '型号名称，仅用于下拉选项和列表显示',
  system_id   VARCHAR(10)  NOT NULL,
  category_id BIGINT UNSIGNED NOT NULL,
  pending     TINYINT(1)   NOT NULL DEFAULT 0 COMMENT '1=导入时自动创建、待人工归类',
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uk_owner_code (owner_id, code),
  UNIQUE KEY uk_owner_label (owner_id, label),
  KEY idx_owner_sys_cat (owner_id, system_id, category_id),
  CONSTRAINT fk_model_owner FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_model_system FOREIGN KEY (system_id) REFERENCES model_systems(id),
  CONSTRAINT fk_model_category FOREIGN KEY (category_id) REFERENCES model_categories(id) ON DELETE CASCADE
) ENGINE=InnoDB COMMENT='规格型号目录（账号隔离）';

-- 5. 使用单位目录（每个账号独立）
CREATE TABLE IF NOT EXISTS units (
  id         BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  owner_id   BIGINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '所属账号ID',
  name       VARCHAR(100) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uk_owner_name (owner_id, name),
  CONSTRAINT fk_unit_owner FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB COMMENT='使用单位目录（账号隔离）';

-- 6. 生产厂家目录（每个账号独立）
CREATE TABLE IF NOT EXISTS makers (
  id         BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  owner_id   BIGINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '所属账号ID',
  name       VARCHAR(100) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uk_owner_name (owner_id, name),
  CONSTRAINT fk_maker_owner FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB COMMENT='生产厂家目录（账号隔离）';

-- 7. 设备台账主表（每个账号独立）
CREATE TABLE IF NOT EXISTS equipment (
  id           BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  owner_id     BIGINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '所属账号ID',
  name         VARCHAR(200) NOT NULL COMMENT '设备名称（必填）',
  model_raw    VARCHAR(100) NOT NULL COMMENT '规格型号原文，如 SOS-1',
  model_id     BIGINT UNSIGNED NULL COMMENT '匹配到的型号目录ID',
  value        DECIMAL(14,2) NOT NULL DEFAULT 0.00 COMMENT '购置价值（元）',
  buy_date     DATE NOT NULL COMMENT '购置日期（必填）',
  use_date     DATE NULL COMMENT '使用日期，不得早于购置日期',
  unit_id      BIGINT UNSIGNED NOT NULL COMMENT '使用单位',
  place        VARCHAR(200) NOT NULL DEFAULT '' COMMENT '使用地点',
  maker_id     BIGINT UNSIGNED NULL COMMENT '生产厂家',
  factory_date DATE NULL COMMENT '出厂日期',
  factory_no   VARCHAR(100) NOT NULL DEFAULT '' COMMENT '出厂编号',
  created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  KEY idx_owner (owner_id),
  KEY idx_model (model_id),
  KEY idx_unit (unit_id),
  KEY idx_maker (maker_id),
  KEY idx_buy_date (buy_date),
  KEY idx_name (name),
  CONSTRAINT chk_value CHECK (value >= 0),
  CONSTRAINT chk_use_date CHECK (use_date IS NULL OR use_date >= buy_date),
  CONSTRAINT fk_eq_owner FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_eq_model FOREIGN KEY (model_id) REFERENCES model_catalog(id) ON DELETE SET NULL,
  CONSTRAINT fk_eq_unit FOREIGN KEY (unit_id) REFERENCES units(id) ON DELETE RESTRICT,
  CONSTRAINT fk_eq_maker FOREIGN KEY (maker_id) REFERENCES makers(id) ON DELETE SET NULL
) ENGINE=InnoDB COMMENT='设备购置台账（账号隔离）';

-- 8. 附件表（随设备归属账号，路径全局唯一）
CREATE TABLE IF NOT EXISTS attachments (
  id            BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  equipment_id  BIGINT UNSIGNED NOT NULL,
  original_name VARCHAR(255) NOT NULL COMMENT '上传时的原始文件名',
  disk_name     VARCHAR(255) NOT NULL COMMENT '服务端存储文件名',
  storage_path  VARCHAR(500) NOT NULL COMMENT '相对路径，如 attachments/xxx_file.pdf',
  mime_type     VARCHAR(100) NOT NULL DEFAULT '',
  file_size     BIGINT UNSIGNED NOT NULL DEFAULT 0,
  uploaded_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uk_disk_name (disk_name),
  KEY idx_equipment (equipment_id),
  CONSTRAINT fk_att_eq FOREIGN KEY (equipment_id) REFERENCES equipment(id) ON DELETE CASCADE
) ENGINE=InnoDB COMMENT='设备附件';

-- 9. 导入批次记录
CREATE TABLE IF NOT EXISTS import_batches (
  id          BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  owner_id    BIGINT UNSIGNED NOT NULL DEFAULT 1 COMMENT '所属账号ID',
  filename    VARCHAR(255) NOT NULL,
  row_count   INT NOT NULL DEFAULT 0,
  new_models  JSON NULL COMMENT '本次自动新建的待归类型号列表',
  operator_id BIGINT UNSIGNED NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_imp_owner FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_imp_user FOREIGN KEY (operator_id) REFERENCES users(id) ON DELETE SET NULL
) ENGINE=InnoDB COMMENT='导入批次';

-- ============================================================
-- 初始数据（归属 admin，id=1；新建账号时由后端自动初始化默认目录）
-- ============================================================

INSERT IGNORE INTO users(username, password_hash, display_name, role) VALUES
('admin', 'scrypt$688e17ab8ccd74ea3d6f60343f669098$022259252fec802027ddfe7110bd28b6fdd52869b7998cd81de42b62afe82ff51f8f6765fdf58c833edc23cd746052b795ac665e3085c771afd7300355c4eaa1', 'admin', 'admin');

INSERT IGNORE INTO model_systems(id, name, all_label, other_label, sort_no) VALUES
('wz', '微震系统',           '全部微震', '其他微震设备', 1),
('yl', '应力系统',           '全部应力', '非标 / 其他',  2),
('zj', '钻机',               '全部钻机', '其他钻机',     3),
('qt', '其他监测与辅助设备', '全部其他', '其他设备',     4);

INSERT IGNORE INTO model_categories(id, owner_id, system_id, category_code, label) VALUES
(1, 1, 'wz', 'SOS',    'SOS'),
(2, 1, 'wz', 'STI',    'STI'),
(3, 1, 'wz', 'KZS-1',  'KZS-1 分站'),
(4, 1, 'yl', 'KJ2305', 'KJ2305'),
(5, 1, 'zj', 'CMS1',   'CMS1 深孔钻车'),
(6, 1, 'zj', 'ZDY',    'ZDY 履带式钻车'),
(7, 1, 'zj', 'ZQLC',   'ZQLC 风动钻机'),
(8, 1, 'qt', '未分类', '未分类');

INSERT IGNORE INTO model_catalog(id, owner_id, code, label, system_id, category_id, pending) VALUES
(1, 1, 'SOS',   'SOS',            'wz', 1, 0),
(2, 1, 'STI',   'STI',            'wz', 2, 0),
(3, 1, 'KZS-1', 'KZS-1 分站',     'wz', 3, 0),
(4, 1, 'KJ2305','KJ2305',         'yl', 4, 0),
(5, 1, 'CMS1',  'CMS1 深孔钻车',  'zj', 5, 0),
(6, 1, 'ZDY',   'ZDY 履带式钻车', 'zj', 6, 0),
(7, 1, 'ZQLC',  'ZQLC 风动钻机',  'zj', 7, 0);

INSERT IGNORE INTO units(owner_id, name) VALUES
(1, '防冲办公室'), (1, '钻探队'), (1, '综采一区'), (1, '掘进一区'), (1, '机电科');
