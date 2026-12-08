import getpass
import requests


def prompt_password():
    password = getpass.getpass("New admin password (min 10 characters): ")
    if len(password) < 10:
        raise SystemExit("Password must be at least 10 characters.")
    confirm = getpass.getpass("Confirm password: ")
    if password != confirm:
        raise SystemExit("Passwords do not match.")
    return password


def setup_admin():
    url = "http://localhost:8080/api/auth/setup-admin"
    password = prompt_password()
    data = {
        "username": "admin",
        "full_name": "System Administrator",
        "password": password,
        "role": "ADMIN",
    }

    print(f"Attempting to create first admin user at {url}...")
    try:
        response = requests.post(url, json=data)
        if response.status_code == 200:
            print("SUCCESS: Admin user 'admin' created.")
        else:
            print(f"FAILED: {response.json().get('detail', 'Unknown error')}")
    except Exception as e:
        print(f"ERROR: Could not connect to the server. Make sure IIS is running. {e}")


if __name__ == "__main__":
    setup_admin()
