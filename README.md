<img width="1917" height="932" alt="Screenshot 2026-12-07 232748" src="https://github.com/user-attachments/assets/7300c114-fe57-482a-a7a0-1ffa09382e5a" />




Here is the complete `README.md` ready to copy and paste directly (no extra formatting around the outer block, or use the copy button on the single block below):

```markdown
# Real-Time Collaborative Task Board

A full-stack, real-time collaborative Kanban and task management web application that enables teams to create boards, organize tasks across workflow stages, and see live updates instantly across connected clients.

## Features

- **Real-Time Synchronization:** Instant updates across all connected users when tasks or columns are created, updated, moved, or deleted.
- **Drag-and-Drop Workflow:** Intuitive board and list management to move tasks across statuses (*To Do*, *In Progress*, *Done*).
- **Collaborative Workspaces:** Multi-user board access with live presence and task assignment.
- **Authentication & Authorization:** Secure user registration, login, and protected routes.
- **Responsive UI:** Clean, modern interface built for both desktop and mobile screens.

## Tech Stack

- **Frontend:** React.js, Tailwind CSS, Vite
- **Backend:** Node.js, Express.js
- **Real-Time Engine:** Socket.IO / WebSockets
- **Database:** MongoDB (Mongoose)
- **Authentication:** JWT / NextAuth.js

## Project Structure

- `client/` — Frontend React application (`src/components`, `src/context`, `src/pages`, `src/main.jsx`)
- `server/` — Backend Express & WebSocket server (`controllers`, `models`, `routes`, `server.js`)
- `README.md` — Project documentation

## Getting Started

### Prerequisites

- Node.js (v18 or higher)
- npm or yarn
- MongoDB (local instance or MongoDB Atlas URI)

### Installation

1. Clone the repository:
   ```bash
   git clone [https://github.com/Mayashankar30/real-time-collaborative-task-board.git](https://github.com/Mayashankar30/real-time-collaborative-task-board.git)
   cd real-time-collaborative-task-board

```

2. Install server dependencies:
```bash
cd server
npm install

```


3. Install client dependencies:
```bash
cd ../client
npm install

```



### Environment Variables

Create a `.env` file in the `server/` directory:

```env
PORT=5000
MONGO_URI=your_mongodb_connection_string
JWT_SECRET=your_jwt_secret_key
CLIENT_URL=http://localhost:5173

```

Create a `.env` file in the `client/` directory:

```env
VITE_API_URL=http://localhost:5000

```

### Running the Application

1. Start the backend server:
```bash
cd server
npm run dev

```


2. Start the frontend development server:
```bash
cd client
npm run dev

```


3. Open `http://localhost:5173` in your browser.

## Future Enhancements

* Role-based access control (Admin, Editor, Viewer)
* Activity logs and task comment threads
* Due date reminders and email notifications
* File attachments and rich-text task descriptions

## Author

**Maya Shankar**

* GitHub: [@Mayashankar30](https://www.google.com/search?q=https://github.com/Mayashankar30)
* Portfolio: [portfoli-one-black.vercel.app](https://portfoli-one-black.vercel.app/)

## License

This project is licensed under the MIT License.

```

```
