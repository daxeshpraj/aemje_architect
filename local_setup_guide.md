# Aemje Architect - Local Development Setup Guide

Follow these steps to set up the entire application on your local machine using the codebase and database backup from this server.

---

## Prerequisites

Ensure you have the following installed on your local machine:
1. **Git**: [Download Git](https://git-scm.com/)
2. **Node.js** (v18 or higher recommended): [Download Node.js](https://nodejs.org/)
3. **Python** (v3.10 or higher): [Download Python](https://www.python.org/)
4. **PostgreSQL** (v16 or higher, matching server v18 is ideal): [Download PostgreSQL](https://www.postgresql.org/)

---

## 1. Database Setup

To migrate the existing database from the server to your local machine:

1. **Download the Database Backup**:
   Download the backup file `aemje_architect_db.backup` generated in the root of the server project directory (`c:\inetpub\Aemje Project\aemje_architect_db.backup`) to your local machine.
   
2. **Create the local Database**:
   Open pgAdmin or run the following command in your terminal/command prompt to create the target database:
   ```bash
   createdb -U postgres aemje_architect_db
   ```
   *(Enter your local PostgreSQL password when prompted)*

3. **Restore the Database Backup**:
   Run the following command to restore the schema and data from the backup:
   ```bash
   pg_restore -U postgres -d aemje_architect_db -v "path/to/aemje_architect_db.backup"
   ```
   *(Replace `"path/to/aemje_architect_db.backup"` with the actual path to the downloaded backup file on your local machine)*

---

## 2. Clone the Repository

Clone the latest code from GitHub to your local machine:
```bash
git clone https://github.com/daxeshpraj/aemje_architect.git
cd aemje_architect
```

---

## 3. Backend Setup

1. **Navigate to the backend directory**:
   ```bash
   cd backend
   ```

2. **Create a virtual environment**:
   ```bash
   python -m venv venv
   ```

3. **Activate the virtual environment**:
   * **Windows (Command Prompt)**:
     ```cmd
     venv\Scripts\activate.bat
     ```
   * **Windows (PowerShell)**:
     ```powershell
     .\venv\Scripts\activate.ps1
     ```
   * **macOS / Linux**:
     ```bash
     source venv/bin/activate
     ```

4. **Install Python dependencies**:
   ```bash
   pip install --upgrade pip
   pip install -r requirements.txt
   ```

5. **Configure environment variables**:
   Create a file named `.env` in the `backend/` folder and copy/adjust the following settings:
   ```env
   DATABASE_URL="postgresql+asyncpg://postgres:<your-password>@localhost:5432/aemje_architect_db"
   DB_NAME="aemje_architect_db"
   CORS_ORIGINS="http://localhost:3000"
   JWT_SECRET_KEY="<your-jwt-secret>"
   ```
   *(Be sure to replace `<your-password>` with your actual local PostgreSQL password and set a strong `JWT_SECRET_KEY`. Note: if your password contains special characters like `#`, `@`, or `$`, make sure they are URL-encoded. E.g., `$` is encoded as `%24`)*

6. **Database migrations (Alembic)**:
   Schema changes are managed under `backend/alembic/`. New tables/columns must be added via Alembic — do not add new `ALTER` statements to `server.py` lifespan.

   From `backend/` with the venv active and `DATABASE_URL` set in `.env`:

   * **Existing DB (already has tables)** — mark the empty baseline as applied without running DDL:
     ```bash
     alembic stamp head
     ```
     See also `backend/alembic/README`.

   * **Apply migrations** (after new revisions exist, or on a DB that should run them):
     ```bash
     alembic upgrade head
     ```

   * **Create a new revision** after changing SQLModel models in `server.py`:
     ```bash
     alembic revision --autogenerate -m "describe_your_change"
     ```
     Review the file under `alembic/versions/`, edit if needed, then run `alembic upgrade head`.

7. **Migrate uploaded attachments (Optional)**:
   Copy the `backend/uploads` directory from the server to your local machine's `backend/uploads` folder if you want to keep previously uploaded receipt files and images.

8. **Run the backend server**:
   ```bash
   uvicorn server:app --reload --port 8000
   ```
   The backend API will run locally at `http://localhost:8000`. You can access the API docs at `http://localhost:8000/docs`.

---

## 4. Frontend Setup

1. **Navigate to the Frontend directory**:
   ```bash
   cd ../Frontend
   ```

2. **Install Node dependencies**:
   ```bash
   npm install
   ```

3. **Configure Frontend environment variables**:
   Create a file named `.env` in the `Frontend/` folder:
   ```env
   REACT_APP_BACKEND_URL=http://localhost:8000
   ```
   *(This points the React application to your local FastAPI backend running on port 8000)*

4. **Run the frontend application**:
   ```bash
   npm start
   ```
   This will spin up the development server using Craco. The application will open automatically in your browser at `http://localhost:3000`.

---

## Troubleshooting

- **CORS Errors**: If you encounter CORS policy blocks in the browser console, ensure that `CORS_ORIGINS` in your backend `.env` matches the port of your frontend (e.g. `http://localhost:3000`).
- **Database Connection Issues**: Verify that your PostgreSQL service is running locally on port 5432 and that your credentials in `backend/.env` are correct.
