PRAGMA foreign_keys = ON;
PRAGMA user_version = 3;

CREATE TABLE material (id TEXT PRIMARY KEY, name TEXT NOT NULL) STRICT;
CREATE TABLE instrument (id TEXT PRIMARY KEY, name TEXT NOT NULL) STRICT;
CREATE TABLE action (id TEXT PRIMARY KEY, name TEXT NOT NULL) STRICT;

CREATE TABLE phenomenon (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL CHECK(length(label) > 0),
  effect TEXT NOT NULL CHECK(length(effect) > 0),
  -- 这个现象在世界模型里等于什么操作（空串表示只画不模拟）。
  -- 有值的现象不许由布景"记账"式地记住，必须由引擎状态推出来，
  -- 否则撤销之后画面上留着已经不成立的结论。取值见 preview-src/contracts.js 的 EFFECT_OPS。
  model_op TEXT NOT NULL DEFAULT ''
) STRICT;

CREATE TABLE experiment_rule (
  id TEXT PRIMARY KEY,
  ordinal INTEGER NOT NULL UNIQUE,
  description TEXT NOT NULL CHECK(json_valid(description))
) STRICT;

CREATE TABLE rule_material (
  rule_id TEXT NOT NULL REFERENCES experiment_rule(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL,
  material_id TEXT NOT NULL REFERENCES material(id),
  PRIMARY KEY (rule_id, ordinal),
  UNIQUE (rule_id, material_id)
) STRICT;

CREATE TABLE rule_instrument (
  rule_id TEXT NOT NULL REFERENCES experiment_rule(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL,
  instrument_id TEXT NOT NULL REFERENCES instrument(id),
  PRIMARY KEY (rule_id, ordinal),
  UNIQUE (rule_id, instrument_id)
) STRICT;

CREATE TABLE rule_action (
  rule_id TEXT NOT NULL REFERENCES experiment_rule(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL,
  action_id TEXT NOT NULL REFERENCES action(id),
  PRIMARY KEY (rule_id, ordinal),
  UNIQUE (rule_id, action_id)
) STRICT;

CREATE TABLE rule_phenomenon (
  rule_id TEXT NOT NULL REFERENCES experiment_rule(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL,
  phenomenon_id TEXT NOT NULL REFERENCES phenomenon(id),
  PRIMARY KEY (rule_id, ordinal),
  UNIQUE (rule_id, phenomenon_id)
) STRICT;

-- 只影响速率、不影响是否发生的条件。
-- subject 用 'process:<过程>' 或 'rule:<规则>'：模型过程与规则判定读同一份
-- 定义，不会一边把催化剂当必需、一边又允许它缓慢进行。
-- factor 是这个条件缺席时的速率系数（在场时为 1，多个条件同时缺席取最小）；
-- effect 是给学生看的一句说明，tags 是降级后的现象。
-- model_ref 用台面 id，rule_ref 用规则库 id。
CREATE TABLE rate_factor (
  subject TEXT NOT NULL CHECK(subject LIKE 'process:%' OR subject LIKE 'rule:%'),
  ordinal INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('material','tool','state')),
  model_ref TEXT NOT NULL CHECK(length(model_ref) > 0),
  rule_ref TEXT NOT NULL CHECK(length(rule_ref) > 0),
  role TEXT NOT NULL CHECK(role IN ('accelerator')),
  factor REAL NOT NULL CHECK(factor > 0 AND factor <= 1),
  effect TEXT NOT NULL CHECK(length(effect) > 0),
  tags TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(tags)),
  PRIMARY KEY (subject, ordinal)
) STRICT;

-- 过程与规则的对应关系：同一反应的速率条件只写一份，规则侧按这张表去查。
CREATE TABLE process_rule (
  process_id TEXT PRIMARY KEY,
  rule_id TEXT NOT NULL REFERENCES experiment_rule(id) ON DELETE CASCADE
) STRICT;

-- One signal may require several conditions. Independent signals are combined.
CREATE TABLE model_signal (
  id TEXT PRIMARY KEY,
  ordinal INTEGER NOT NULL UNIQUE,
  label TEXT NOT NULL DEFAULT '',
  visual TEXT NOT NULL DEFAULT '' CHECK(visual IN ('','bubbles','cloudy','blue','copper','rust','flame','steam','whirl')),
  CHECK(length(label) + length(visual) > 0)
) STRICT;

CREATE TABLE model_condition (
  signal_id TEXT NOT NULL REFERENCES model_signal(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL,
  field TEXT NOT NULL,
  comparison TEXT NOT NULL CHECK(comparison IN ('gt','lte')),
  threshold REAL NOT NULL,
  PRIMARY KEY (signal_id, ordinal)
) STRICT;

CREATE TABLE model_material (id TEXT PRIMARY KEY, name TEXT NOT NULL) STRICT;
CREATE TABLE model_tool (id TEXT PRIMARY KEY, name TEXT NOT NULL) STRICT;
CREATE TABLE model_container (id TEXT PRIMARY KEY, name TEXT NOT NULL) STRICT;

CREATE TABLE model_case (
  id TEXT PRIMARY KEY,
  next_step TEXT NOT NULL
) STRICT;

CREATE TABLE case_container (
  case_id TEXT NOT NULL REFERENCES model_case(id) ON DELETE CASCADE,
  ordinal INTEGER NOT NULL,
  type TEXT NOT NULL REFERENCES model_container(id),
  PRIMARY KEY (case_id, ordinal)
) STRICT;

CREATE TABLE case_material (
  case_id TEXT NOT NULL,
  container_ordinal INTEGER NOT NULL,
  ordinal INTEGER NOT NULL,
  material_id TEXT NOT NULL REFERENCES model_material(id),
  quantity REAL NOT NULL CHECK(quantity > 0 AND quantity <= 200),
  PRIMARY KEY (case_id, container_ordinal, ordinal),
  UNIQUE (case_id, container_ordinal, material_id),
  FOREIGN KEY (case_id,container_ordinal) REFERENCES case_container(case_id,ordinal) ON DELETE CASCADE
) STRICT;

CREATE TABLE case_tool (
  case_id TEXT NOT NULL,
  container_ordinal INTEGER NOT NULL,
  ordinal INTEGER NOT NULL,
  tool_id TEXT NOT NULL REFERENCES model_tool(id),
  PRIMARY KEY (case_id, container_ordinal, ordinal),
  UNIQUE (case_id, container_ordinal, tool_id),
  FOREIGN KEY (case_id,container_ordinal) REFERENCES case_container(case_id,ordinal) ON DELETE CASCADE
) STRICT;
