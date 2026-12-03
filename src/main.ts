
import "./style.css";
import { supabase } from "./supabase";

type Todo = {
    id: number;
    task: string;
    completed: boolean;
};

const app = document.querySelector<HTMLDivElement>("#app");

if (!app) {
    throw new Error("App element not found.");
}

app.innerHTML = `
    <main class="container">
        <h1>My Task Manager</h1>
        <p class="subtitle">Manage your tasks with Supabase</p>

        <form id="task-form">
            <input
                id="task-input"
                type="text"
                placeholder="Enter a new task..."
                required
                maxlength="200"
            >
            <button type="submit">Add Task</button>
        </form>

        <p id="status" role="status">Loading tasks...</p>
        <ul id="task-list"></ul>
    </main>
`;

const form = document.querySelector<HTMLFormElement>("#task-form")!;
const input = document.querySelector<HTMLInputElement>("#task-input")!;
const status = document.querySelector<HTMLParagraphElement>("#status")!;
const list = document.querySelector<HTMLUListElement>("#task-list")!;

// READ: Get tasks from Supabase
async function loadTasks(): Promise<void> {
    status.textContent = "Loading tasks...";

    const { data, error } = await supabase
        .from("todos")
        .select("id, task, completed")
        .order("id", { ascending: true });

    if (error) {
        status.textContent = "Failed to load tasks: " + error.message;
        console.error(error);
        return;
    }

    renderTasks(data as Todo[]);
}

// Display the tasks on the page
function renderTasks(tasks: Todo[]): void {
    list.replaceChildren();

    for (const todo of tasks) {
        const item = document.createElement("li");
        item.className = "task-item";

        const taskName = document.createElement("span");
        taskName.textContent = todo.task;
        taskName.className = todo.completed ? "completed" : "";

        const actions = document.createElement("div");
        actions.className = "actions";

        // UPDATE: Mark task complete or pending
        const completeButton = document.createElement("button");
        completeButton.textContent = todo.completed
            ? "Undo"
            : "Complete";

        completeButton.addEventListener("click", async () => {
            const { error } = await supabase
                .from("todos")
                .update({ completed: !todo.completed })
                .eq("id", todo.id);

            if (error) {
                status.textContent = "Update failed: " + error.message;
                return;
            }

            await loadTasks();
        });

        // UPDATE: Edit the task name
        const editButton = document.createElement("button");
        editButton.textContent = "Edit";

        editButton.addEventListener("click", async () => {
            const newTask = prompt("Edit task:", todo.task);

            if (newTask === null) return;

            if (!newTask.trim()) {
                status.textContent = "Task cannot be empty.";
                return;
            }

            const { error } = await supabase
                .from("todos")
                .update({ task: newTask.trim() })
                .eq("id", todo.id);

            if (error) {
                status.textContent = "Edit failed: " + error.message;
                return;
            }

            await loadTasks();
        });

        // DELETE: Remove a task
        const deleteButton = document.createElement("button");
        deleteButton.textContent = "Delete";
        deleteButton.className = "delete-button";

        deleteButton.addEventListener("click", async () => {
            const confirmed = confirm(
                `Delete "${todo.task}"?`
            );

            if (!confirmed) return;

            const { error } = await supabase
                .from("todos")
                .delete()
                .eq("id", todo.id);

            if (error) {
                status.textContent = "Delete failed: " + error.message;
                return;
            }

            await loadTasks();
        });

        actions.append(
            completeButton,
            editButton,
            deleteButton
        );

        item.append(taskName, actions);
        list.appendChild(item);
    }

    status.textContent = `You have ${tasks.length} task(s).`;
}

// CREATE: Add a new task
form.addEventListener("submit", async (event) => {
    event.preventDefault();

    const task = input.value.trim();

    if (!task) return;

    const { error } = await supabase
        .from("todos")
        .insert({ task });

    if (error) {
        status.textContent = "Failed to add task: " + error.message;
        console.error(error);
        return;
    }

    input.value = "";
    await loadTasks();
});

loadTasks();
