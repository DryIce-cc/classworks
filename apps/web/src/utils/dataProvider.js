// 数据层：全本地 IndexedDB，无云端/同步。返回值统一信封：{ ok: true, data } / { ok: false, error: { code, message } }
import { openDB } from 'idb'

const DB_NAME = 'ClassworksDB'
// 版本号只增不改：老用户库里已无人使用的 store 不要动，升版本会触发迁移
const DB_VERSION = 3

export const openDataStore = (name, version) =>
  openDB(name, version, {
    upgrade(db) {
      if (!db.objectStoreNames.contains('kv')) {
        db.createObjectStore('kv')
      }
    },
  })

const ok = (data) => ({ ok: true, data })

const formatError = (message, code = 'UNKNOWN_ERROR') => ({
  ok: false,
  error: { code, message },
})

export function createDataProvider(initDB, requiredEntry) {
  async function withDB(operation) {
    const db = await initDB()
    try {
      return await operation(db)
    } finally {
      db.close()
    }
  }

  function write(operation) {
    return withDB(async (db) => {
      const transaction = db.transaction('kv', 'readwrite')
      const store = transaction.store
      // Demo 换批次或清空后，仍开着旧编辑框的标签页不能写回旧数据。
      if (requiredEntry && (await store.get(requiredEntry.key)) !== requiredEntry.value) {
        await transaction.done
        throw new Error('Demo 数据已更换，请刷新页面')
      }
      try {
        const [result] = await Promise.all([operation(store), transaction.done])
        return result
      } catch (error) {
        try { transaction.abort() } catch { /* 事务可能已自动中止 */ }
        await transaction.done.catch(() => {})
        throw error
      }
    })
  }

  return {
    async loadData(key) {
      try {
        const raw = await withDB(db => db.get('kv', key))
        if (!raw) return formatError('数据不存在', 'NOT_FOUND')
        return ok(JSON.parse(raw))
      } catch (error) {
        return formatError('读取本地数据失败：' + error)
      }
    },

    async saveData(key, data) {
      try {
        const value = JSON.stringify(data)
        await write(store => store.put(value, key))
        return ok(true)
      } catch (error) {
        return formatError('保存本地数据失败：' + error)
      }
    },

    // 在同一个事务里读写所有记录，供需要保留并发更新的调用方使用。
    async updateData(updates) {
      try {
        const records = await write(store => Promise.all(updates.map(async ([key, update]) => {
          const raw = await store.get(key)
          const current = raw === undefined ? undefined : JSON.parse(raw)
          const next = update(current)
          if (next === undefined) await store.delete(key)
          else await store.put(JSON.stringify(next), key)
          return next
        })))
        return ok(records)
      } catch (error) {
        return formatError('保存本地数据失败：' + error)
      }
    },

    // 删掉整个键；某天一门都不剩时用，免得存档留空壳
    async deleteData(key) {
      try {
        await write(store => store.delete(key))
        return ok(true)
      } catch (error) {
        return formatError('删除本地数据失败：' + error)
      }
    },

    // 列出存档名。调用方要多少给多少（受 limit 限制）
    async loadKeys({ limit = 100 } = {}) {
      try {
        const keys = await withDB(db => db.getAllKeys('kv'))
        return ok(keys.sort().slice(0, limit))
      } catch (error) {
        return formatError('获取本地键名列表失败：' + error.message)
      }
    },
  }
}

export default createDataProvider(() => openDataStore(DB_NAME, DB_VERSION))
