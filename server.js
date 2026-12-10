import path from "node:path";
import express from "express";
import { MongoClient, ObjectId } from "mongodb";
import { sanitizeLocation } from "./public/location.js";

const app = express();

const PORT = process.env.PORT ?? 3000;

const client = new MongoClient(
	process.env.MONGODB_URI ?? "mongodb://127.0.0.1:27017",
);

app.use(express.json());
app.use(express.static(path.join(import.meta.dirname, "public")));

await client.connect();
console.log("Connected to MongoDB");
const db = client.db("StudentPlanner");

// The Tasks collection. A task may carry an optional nested `location`:
//   { latitude: Number, longitude: Number, accuracy: Number }
// This project uses the native MongoDB driver (no Mongoose), so instead of a
// Mongoose schema the shape is enforced by sanitizeLocation() every time a
// task is written. Older documents simply have no `location` field.
const tasks = db.collection("Tasks");

function isMongoId(value) {
	return typeof value === "string" && /^[a-f\d]{24}$/i.test(value);
}

app.get("/api/tasks", async (_req, res) => {
	try {
		const allTasks = await tasks.find({}).toArray();
		res.json(allTasks);
	} catch (error) {
		console.error(error);
		res.status(500).json({
			message: "Unable to retrieve tasks",
		});
	}
});

app.post("/api/tasks", async (req, res) => {
	try {
		const title = req.body.title;

		if (!title?.trim()) {
			return res.status(400).json({
				message: "Please enter a task title",
			});
		}

		const newTask = {
			title: title.trim(),
			completed: false,
			location: sanitizeLocation(req.body.location),
		};

		const result = await tasks.insertOne(newTask);

		res.status(201).json({
			_id: result.insertedId,
			...newTask,
		});
	} catch (error) {
		console.error(error);

		res.status(500).json({
			message: "Unable to add task",
		});
	}
});

app.put("/api/tasks/:id", async (req, res) => {
	try {
		const id = req.params.id;
		const { title, completed } = req.body;

		if (!isMongoId(id)) {
			return res.status(400).json({
				message: "Invalid task ID",
			});
		}

		const result = await tasks.updateOne(
			{ _id: new ObjectId(id) },
			{
				$set: {
					title: title,
					completed: Boolean(completed),
					updatedAt: new Date(),
					lastUpdatedFrom: "Student Planner",
				},
			},
		);

		if (result.matchedCount === 0) {
			return res.status(404).json({
				message: "Task not found",
			});
		}

		res.json({
			success: true,
			modifiedCount: result.modifiedCount,
		});
	} catch (error) {
		console.error(error);
		res.status(500).json({
			message: "Could not update task",
		});
	}
});

app.post("/api/sync-tasks", async (req, res) => {
	try {
		// Accept a plain array (what the app sends) or { tasks: [...] }.
		const offlineTasks = Array.isArray(req.body) ? req.body : req.body?.tasks;

		if (!Array.isArray(offlineTasks)) {
			return res.status(400).json({
				message: "Tasks must be sent as an array",
			});
		}

		const savedTasks = [];

		for (const task of offlineTasks) {
			if (
				typeof task.title !== "string" ||
				!task.title.trim() ||
				task.id === undefined ||
				task.id === null
			) {
				continue;
			}

			const localId = String(task.id);

			// A task that already lives in MongoDB (e.g. one the user ticked off)
			// is matched by its MongoDB id so it is updated, never duplicated.
			const filter = isMongoId(task.mongoId)
				? { _id: new ObjectId(task.mongoId) }
				: { localId: localId };

			const savedTask = await tasks.findOneAndUpdate(
				filter,
				{
					$set: {
						title: task.title.trim(),
						completed: Boolean(task.completed),
						// Keep the location when the task has one; null otherwise.
						location: sanitizeLocation(task.location),
					},
					$setOnInsert: {
						localId: localId,
					},
				},
				{ upsert: true, returnDocument: "after" },
			);

			savedTasks.push({
				localId: localId,
				mongoId: savedTask._id.toString(),
			});
		}

		res.json({
			message: "Synchronisation successful",
			savedTasks: savedTasks,
		});
	} catch (error) {
		console.error("Sync error:", error);

		res.status(500).json({
			message: "Synchronisation failed",
		});
	}
});

app.delete("/api/tasks/:id", async (req, res) => {
	try {
		const id = req.params.id;

		if (!isMongoId(id)) {
			return res.status(400).json({
				message: "Invalid task ID",
			});
		}

		const result = await tasks.deleteOne({
			_id: new ObjectId(id),
		});

		// No matching document is also an acceptable
		// final state for a repeated delete request.
		res.json({
			success: true,
			deletedCount: result.deletedCount,
		});
	} catch (error) {
		console.error(error);
		res.status(500).json({
			message: "Could not delete task",
		});
	}
});

app.listen(PORT, () => {
	console.log(`Server running at http://localhost:${PORT}`);
});
