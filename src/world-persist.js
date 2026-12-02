/* L3 · 持久层（Persistence）
   ------------------------------------------------------------------
   只负责一件事：会话快照与浏览器存储之间的"存储协议"。

   它不认识 world、不认识 DOM、不认识渲染，只认三样东西：
   存储键（来自 L0 契约）、快照结构、版本号。

   为什么要有这一层：原先 world-ui.js 里 save / saveWorkspace / resume
   三处直接对着 localStorage 读写，并且用 `try {} catch {}` 把解析错误、
   配额错误、隐私模式禁用全部吞掉——用户看到的是"没恢复"，而不是"为什么
   没恢复"。这里把失败原因分成 empty / corrupt / quota / unavailable 四种，
   由调用方决定怎么提示。

   数据分类约定（与数据分类文档对应）：
   - 进本层的只有 S（会话状态）、V（视图状态）、H（历史）
   - 不进本层的：K 知识、C 契约、E 证据（证据随记录走，不随快照走）
   - 派生态不单独存，重启时由状态重算 */
const WorldPersist = (() => {
  "use strict";

  const { STORAGE, LIMITS } = CONTRACTS;

  /* 失败原因枚举：调用方按这个决定提示文案，不要靠 error.message 猜。 */
  const FAIL = {
    empty: "empty",        // 从没存过
    corrupt: "corrupt",    // JSON 坏了
    quota: "quota",        // 写不进去（配额/超限）
    unavailable: "unavailable", // 隐私模式、被禁用
    version: "version"     // 结构版本不兼容
  };

  function read(key) {
    let raw;
    try {
      raw = localStorage.getItem(key);
    } catch (error) {
      return { ok: false, reason: FAIL.unavailable, error };
    }
    if (!raw) return { ok: false, reason: FAIL.empty };
    try {
      return { ok: true, data: JSON.parse(raw) };
    } catch (error) {
      return { ok: false, reason: FAIL.corrupt, error };
    }
  }

  function write(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return { ok: true };
    } catch (error) {
      /* Safari 无痕模式抛 QuotaExceededError，普通超限也抛它，按配额处理。 */
      return { ok: false, reason: FAIL.quota, error };
    }
  }

  /* 工作区包：current 是"现在"，history 是"过去"。
     历史若自带 toJSON（增量链）就用它的序列化形式，否则按数组存——
     持久层不认识差分格式，只负责"照原样存、照原样还"。 */
  function packWorkspace(current, history) {
    const depth = LIMITS.undoDepth;
    const packStack = (stack, legacyKey) => {
      if (stack && typeof stack.toJSON === "function") return stack.toJSON();
      const list = stack && Array.isArray(stack[legacyKey]) ? stack[legacyKey] : Array.isArray(stack) ? stack : [];
      return { limit: depth, nodes: [] , legacy: list.slice(-depth) };
    };
    return {
      schema: STORAGE.schema,
      savedAt: Date.now(),
      current,
      history: {
        undo: packStack(history && history.undo, "undo"),
        redo: packStack(history && history.redo, "redo")
      }
    };
  }

  /* 解包时做三道校验，任何一道不过就当没存过：
     1) 是对象、有 current；2) schema 不高于当前版本；3) history 形状可用。
     缺 schema 的旧数据按 v1 兼容放行（字段名没变），写入时自动补上。
     history 的两种形态（增量链 {nodes} / 裸数组）都原样返回，
     由历史层自己判断能否加载——持久层不解析差分。 */
  function unpackWorkspace(data) {
    if (!data || typeof data !== "object") return { ok: false, reason: FAIL.corrupt };
    if (!data.current || typeof data.current !== "object") return { ok: false, reason: FAIL.corrupt };
    if (Number.isFinite(data.schema) && data.schema > STORAGE.schema) {
      return { ok: false, reason: FAIL.version };
    }
    const source = data.history && typeof data.history === "object" ? data.history : {};
    const pick = value => {
      if (Array.isArray(value)) return value;
      if (value && typeof value === "object") return value.legacy || value;
      return { nodes: [] };
    };
    return {
      ok: true,
      current: data.current,
      history: { undo: pick(source.undo), redo: pick(source.redo) },
      legacy: !Number.isFinite(data.schema)
    };
  }

  function loadProfiles() {
    const result = read(STORAGE.profiles);
    if (!result.ok) return { ok: false, reason: result.reason, data: {} };
    const data = result.data && typeof result.data === "object" ? result.data : {};
    return { ok: true, data };
  }

  function saveProfiles(profiles) {
    return write(STORAGE.profiles, profiles);
  }

  function saveWorkspace(current, history) {
    return write(STORAGE.workspace, packWorkspace(current, history));
  }

  function loadWorkspace() {
    const result = read(STORAGE.workspace);
    if (!result.ok) return result;
    return unpackWorkspace(result.data);
  }

  function loadTaskRecords() {
    const result = read(STORAGE.taskRecords);
    return result.ok && result.data && typeof result.data === "object" ? result.data : {};
  }

  /* 仅用于"清台/重来"：只删本模块管的键，不碰别的模块。 */
  function clearWorkspace() {
    try {
      localStorage.removeItem(STORAGE.workspace);
      return { ok: true };
    } catch (error) {
      return { ok: false, reason: FAIL.unavailable, error };
    }
  }

  /* 会话级存储（关掉标签页即失效）：任务选择这类"这次想做什么"的临时意图。
     与 localStorage 共用同一套失败枚举，调用方不必区分两套 API。 */
  function readSession(key) {
    let raw;
    try {
      raw = sessionStorage.getItem(key);
    } catch (error) {
      return { ok: false, reason: FAIL.unavailable, error };
    }
    if (!raw) return { ok: false, reason: FAIL.empty };
    try {
      return { ok: true, data: JSON.parse(raw) };
    } catch (error) {
      return { ok: false, reason: FAIL.corrupt, error };
    }
  }

  function writeSession(key, value) {
    try {
      sessionStorage.setItem(key, JSON.stringify(value));
      return { ok: true };
    } catch (error) {
      return { ok: false, reason: FAIL.quota, error };
    }
  }

  return Object.freeze({
    FAIL, read, write, readSession, writeSession,
    packWorkspace, unpackWorkspace,
    loadProfiles, saveProfiles, saveWorkspace, loadWorkspace, loadTaskRecords, clearWorkspace
  });
})();
