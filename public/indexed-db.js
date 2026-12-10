// IndexedDB helper for the offline task store.
//
// The whole task object is stored with structured cloning, so the nested
// `location` property needs no schema change and no database version bump.
// Every function below passes the full task object through - none of them
// rebuilds a smaller object - so `location` is never dropped.

const DB_NAME = "StudentPlannerDB";
const DB_VERSION = 1;
const STORE = "tasks";

let dbPromise;

export function openDatabase() {
	dbPromise ??= new Promise((resolve, reject) => {
		const request = indexedDB.open(DB_NAME, DB_VERSION);

		request.onupgradeneeded = () => {
			request.result.createObjectStore(STORE, {
				keyPath: "id",
				autoIncrement: true,
			});
		};
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => {
			dbPromise = undefined;
			reject(request.error);
		};
	});
	return dbPromise;
}

// Runs one request inside one transaction and resolves when it has committed.
async function run(mode, work) {
	const db = await openDatabase();
	return new Promise((resolve, reject) => {
		const transaction = db.transaction(STORE, mode);
		const request = work(transaction.objectStore(STORE));
		transaction.oncomplete = () => resolve(request?.result);
		transaction.onerror = () => reject(transaction.error);
		transaction.onabort = () => reject(transaction.error);
	});
}

/** Adds a task (including its optional `location`) and resolves with its new id. */
export function addTask(task) {
	return run("readwrite", (store) =>
		store.add({
			...task,
			location: task.location ?? null,
			synced: task.synced === true,
			deleted: false,
		}),
	);
}

export function getAllTasks() {
	return run("readonly", (store) => store.getAll());
}

/** Saves the full task object back (insert or replace). */
export function updateTask(task) {
	return run("readwrite", (store) => store.put(task));
}

export function deleteTask(id) {
	return run("readwrite", (store) => store.delete(id));
}

/** Tasks that still need to be uploaded (new, or changed since the last sync). */
export async function getPendingTasks() {
	const tasks = await getAllTasks();
	return tasks.filter((task) => task.synced === false && task.deleted !== true);
}

export async function markTaskSynced(id, mongoId) {
	const tasks = await getAllTasks();
	const task = tasks.find((item) => item.id === id);
	if (task) {
		await updateTask({ ...task, synced: true, mongoId });
	}
}

/**
 * Deleting a task that never reached MongoDB just removes it.
 * A task that is already in MongoDB is kept as a "deleted" marker until
 * the server confirms the deletion.
 */
export async function markTaskDeleted(id) {
	const tasks = await getAllTasks();
	const task = tasks.find((item) => item.id === id);
	if (!task) return;

	if (task.mongoId) {
		await updateTask({ ...task, deleted: true });
	} else {
		await deleteTask(id);
	}
}

export async function getPendingDeletions() {
	const tasks = await getAllTasks();
	return tasks.filter((task) => task.deleted === true && task.mongoId);
}
