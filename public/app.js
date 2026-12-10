import {
	addTask,
	getAllTasks,
	getPendingDeletions,
	getPendingTasks,
	markTaskDeleted,
	markTaskSynced,
	openDatabase,
	deleteTask,
	updateTask,
} from "./indexed-db.js";
import {
	formatAccuracy,
	formatCoordinates,
	mapUrl,
	sanitizeLocation,
} from "./location.js";

/* ---------- DOM lookups ---------- */

const $taskList = document.querySelector("#taskList");
const $taskForm = document.querySelector("#taskForm");
const $taskInput = document.querySelector("#taskInput");
const $formError = document.querySelector("#formError");
const $syncButton = document.querySelector("#syncButton");
const $syncStatus = document.querySelector("#syncStatus");
const $taskSummary = document.querySelector("#taskSummary");
const $emptyState = document.querySelector("#emptyState");
const $connectionChip = document.querySelector("#connectionChip");
const $taskTemplate = document.querySelector("#taskTemplate");
const $deleteDialog = document.querySelector("#deleteDialog");
const $deleteTaskName = document.querySelector("#deleteTaskName");

// Geolocation controls (IDs match the lecture slides)
const getLocationBtn = document.getElementById("getLocationBtn");
const clearLocationBtn = document.getElementById("clearLocationBtn");
const locationStatus = document.getElementById("locationStatus");
const openMapLink = document.getElementById("openMapLink");

/* ---------- Geolocation ---------- */

// Holds the coordinates until the current task is saved. Declared once and
// shared with the submit handler below.
let selectedLocation = null;

const HIGH_ACCURACY_OPTIONS = {
	enableHighAccuracy: true,
	timeout: 5_000,
	maximumAge: 0,
};

const FALLBACK_LOCATION_OPTIONS = {
	enableHighAccuracy: false,
	timeout: 15_000,
	maximumAge: 60_000,
};

function requestPosition(options) {
	return new Promise((resolve, reject) => {
		navigator.geolocation.getCurrentPosition(resolve, reject, options);
	});
}

getLocationBtn.addEventListener("click", async () => {
	if (!navigator.geolocation) {
		locationStatus.textContent =
			"Location is not supported in this browser. You can still save the task.";
		return;
	}

	// Start fresh so a failed attempt can never leave an older position behind.
	setSelectedLocation(null);
	locationStatus.textContent = "Finding your location…";
	getLocationBtn.disabled = true;

	try {
		let position;
		try {
			position = await requestPosition(HIGH_ACCURACY_OPTIONS);
		} catch (error) {
			// Desktops, laptops, and indoor devices often time out on GPS/high-accuracy
			// fixes; fall back to standard network/cached location before giving up.
			if (error.code === error.PERMISSION_DENIED) throw error;
			locationStatus.textContent =
				"High accuracy timed out, trying standard location…";
			position = await requestPosition(FALLBACK_LOCATION_OPTIONS);
		}

		const c = position.coords;
		setSelectedLocation({
			latitude: c.latitude,
			longitude: c.longitude,
			accuracy: Math.round(c.accuracy),
		});
		getLocationBtn.disabled = false;
	} catch (error) {
		showLocationError(error);
	}
});

clearLocationBtn.addEventListener("click", () => {
	setSelectedLocation(null);
	locationStatus.textContent = "No location selected.";
});

function showLocationError(error) {
	let message = "Location could not be obtained.";
	if (error.code === error.PERMISSION_DENIED)
		message =
			"Permission denied. Allow location for this site in your browser settings to try again.";
	else if (error.code === error.POSITION_UNAVAILABLE)
		message = "Position unavailable. Check that location services are on.";
	else if (error.code === error.TIMEOUT)
		message = "Request timed out. Try again, ideally with a clearer signal.";

	selectedLocation = null;
	locationStatus.textContent = `${message} You can still save the task without a location.`;
	updateLocationControls();
	getLocationBtn.disabled = false;
}

// Single place that changes selectedLocation and keeps the controls in step.
function setSelectedLocation(location) {
	selectedLocation = location;
	if (location) {
		const accuracy = formatAccuracy(location);
		locationStatus.textContent =
			`Location captured: ${formatCoordinates(location)}` +
			(accuracy ? ` (${accuracy})` : "");
	}
	updateLocationControls();
}

function updateLocationControls() {
	if (selectedLocation) {
		openMapLink.href = mapUrl(selectedLocation);
		openMapLink.hidden = false;
		clearLocationBtn.hidden = false;
		getLocationBtn.textContent = "Update location";
	} else {
		openMapLink.hidden = true;
		openMapLink.removeAttribute("href");
		clearLocationBtn.hidden = true;
		getLocationBtn.textContent = "Get My Location";
	}
}

// Permissions API: this only *reads* the state, it never asks for access.
async function watchLocationPermission() {
	try {
		const status = await navigator.permissions.query({ name: "geolocation" });
		const apply = () => {
			if (status.state === "denied" && !selectedLocation) {
				locationStatus.textContent =
					"Location is blocked for this site. You can still save the task without one.";
			}
		};
		apply();
		status.addEventListener("change", apply);
	} catch {
		// Permissions API not available for geolocation here; the click flow still works.
	}
}

/* ---------- Task list ---------- */

async function displayTasks() {
	const tasks = (await getAllTasks()).filter((task) => task.deleted !== true);

	// Open tasks first, newest first inside each group.
	tasks.sort(
		(a, b) => Number(a.completed) - Number(b.completed) || b.id - a.id,
	);

	$taskList.replaceChildren(...tasks.map(renderTask));
	$emptyState.hidden = tasks.length > 0;

	const open = tasks.filter((task) => !task.completed).length;
	const waiting = tasks.filter((task) => task.synced === false).length;
	$taskSummary.textContent =
		tasks.length === 0
			? "Nothing planned yet"
			: `${open} open, ${tasks.length - open} done` +
				(waiting ? `, ${waiting} waiting to sync` : "");
}

function renderTask(task) {
	const $li = $taskTemplate.content.firstElementChild.cloneNode(true);
	const $checkbox = $li.querySelector("input");
	const $title = $li.querySelector(".task-title");
	const $pin = $li.querySelector(".pin");
	const $state = $li.querySelector(".sync-state");
	const $delete = $li.querySelector(".task-delete");

	$title.textContent = task.title;
	$checkbox.checked = task.completed === true;
	$li.classList.toggle("task--done", task.completed === true);

	// Older tasks have no location; show the pin only when one exists.
	const location = sanitizeLocation(task.location);
	if (location) {
		$pin.hidden = false;
		$pin.href = mapUrl(location);
		$pin.querySelector(".pin-coords").textContent = formatCoordinates(location);
		$pin.querySelector(".pin-accuracy").textContent = formatAccuracy(location);
		$pin.setAttribute(
			"aria-label",
			`View ${formatCoordinates(location)} on map (opens in a new tab)`,
		);
	}

	$state.textContent = task.synced ? "Synced" : "On this device";
	$state.dataset.synced = String(task.synced === true);

	$delete.setAttribute("aria-label", `Delete task: ${task.title}`);

	$checkbox.addEventListener("change", async () => {
		await updateTask({ ...task, completed: $checkbox.checked, synced: false });
		await displayTasks();
		autoSync();
	});

	$delete.addEventListener("click", async () => {
		if (!(await confirmDelete(task.title))) return;
		await markTaskDeleted(task.id);
		await displayTasks();
		autoSync();
	});

	return $li;
}

function confirmDelete(title) {
	$deleteTaskName.textContent = title;
	return new Promise((resolve) => {
		$deleteDialog.addEventListener(
			"close",
			() => resolve($deleteDialog.returnValue === "delete"),
			{ once: true },
		);
		$deleteDialog.returnValue = "";
		$deleteDialog.showModal();
	});
}

/* ---------- Add task ---------- */

$taskForm.addEventListener("submit", async (event) => {
	event.preventDefault();
	const title = $taskInput.value.trim();

	if (title === "") {
		showFormError("Enter a task title to add it.");
		return;
	}
	hideFormError();

	try {
		// Keep every existing task property and attach the optional location.
		const task = {
			title,
			completed: false,
			location: selectedLocation,
		};
		await addTask(task);

		// Start the next task clean.
		$taskInput.value = "";
		setSelectedLocation(null);
		locationStatus.textContent = "No location selected.";

		await displayTasks();
		autoSync();
	} catch (error) {
		console.error(error);
		showFormError("Could not save the task on this device. Try again.");
	}
});

$taskInput.addEventListener("input", hideFormError);

function showFormError(message) {
	$formError.textContent = message;
	$formError.hidden = false;
	$taskInput.setAttribute("aria-invalid", "true");
	$taskInput.focus();
}

function hideFormError() {
	$formError.hidden = true;
	$taskInput.removeAttribute("aria-invalid");
}

/* ---------- Sync with MongoDB ---------- */

let isSyncing = false;

async function syncAll({ announce = true } = {}) {
	if (isSyncing) return;
	isSyncing = true;
	$syncButton.disabled = true;

	try {
		const pending = await getPendingTasks();
		const deletions = await getPendingDeletions();

		if (pending.length === 0 && deletions.length === 0) {
			if (announce) setSyncStatus("Everything is already synced.");
			return;
		}
		setSyncStatus("Syncing…");

		if (pending.length > 0) {
			// Sends the whole task objects, so `location` travels with each task.
			const response = await fetch("/api/sync-tasks", {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(pending),
			});
			const result = await response.json();
			if (!response.ok) throw new Error(result.message || "Sync failed");

			for (const saved of result.savedTasks) {
				const local = pending.find((t) => String(t.id) === saved.localId);
				if (local) await markTaskSynced(local.id, saved.mongoId);
			}
		}

		for (const task of deletions) {
			const response = await fetch(`/api/tasks/${task.mongoId}`, {
				method: "DELETE",
			});
			if (!response.ok) throw new Error("Could not delete task on the server");
			await deleteTask(task.id);
		}

		setSyncStatus(`Synced ${pending.length + deletions.length} change(s).`);
	} catch (error) {
		console.error("Sync failed:", error);
		setSyncStatus(
			navigator.onLine
				? "Could not reach the server. Your tasks are safe on this device."
				: "You are offline. Changes will sync when you reconnect.",
		);
	} finally {
		isSyncing = false;
		$syncButton.disabled = false;
		await displayTasks();
	}
}

function autoSync() {
	if (navigator.onLine) syncAll({ announce: false });
}

function setSyncStatus(message) {
	$syncStatus.textContent = message;
}

$syncButton.addEventListener("click", () => syncAll());

function updateConnectionChip() {
	const online = navigator.onLine;
	$connectionChip.textContent = online ? "Online" : "Offline";
	$connectionChip.dataset.online = String(online);
}

window.addEventListener("online", () => {
	updateConnectionChip();
	syncAll({ announce: false });
});
window.addEventListener("offline", updateConnectionChip);

// Download tasks that exist in MongoDB but not on this device yet.
async function loadTasksFromMongoDB() {
	try {
		const response = await fetch("/api/tasks");
		if (!response.ok) throw new Error("Could not retrieve MongoDB tasks");

		const mongoTasks = await response.json();
		const localTasks = await getAllTasks();

		for (const mongoTask of mongoTasks) {
			const alreadyExists = localTasks.some(
				(task) =>
					task.mongoId === mongoTask._id ||
					(mongoTask.localId && String(task.id) === mongoTask.localId),
			);

			if (!alreadyExists) {
				await addTask({
					title: mongoTask.title,
					completed: mongoTask.completed,
					// Older MongoDB tasks have no location field.
					location: sanitizeLocation(mongoTask.location),
					mongoId: mongoTask._id,
					synced: true,
				});
			}
		}
	} catch (error) {
		console.error("MongoDB download error:", error);
	}
}

/* ---------- Start ---------- */

async function startApp() {
	try {
		await openDatabase();
		updateConnectionChip();
		updateLocationControls();
		watchLocationPermission();
		await loadTasksFromMongoDB();
		await displayTasks();
		autoSync();
	} catch (error) {
		console.error(error);
		setSyncStatus("Unable to start the app. Reload the page to try again.");
	}
}

startApp();
