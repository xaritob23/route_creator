export type StoredCity = { id: string; name: string; binary: Uint8Array; created: number }
const database = 'route-creator-cities-v1'
export const activeCityKey = 'route-creator-active-city'
function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(database, 1)
    req.onupgradeneeded = () => req.result.createObjectStore('cities', { keyPath: 'id' })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}
async function request<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('cities', mode), req = action(tx.objectStore('cities'))
      tx.oncomplete = () => resolve(req.result)
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
  } finally { db.close() }
}
export const listCities = () => request<StoredCity[]>('readonly', (store) => store.getAll())
export const getCity = (id: string) => request<StoredCity | undefined>('readonly', (store) => store.get(id))
export const saveCity = (city: StoredCity) => request<IDBValidKey>('readwrite', (store) => store.put(city))
export const deleteCity = (id: string) => request<undefined>('readwrite', (store) => store.delete(id))
