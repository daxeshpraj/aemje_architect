import getpass
import requests


def test_api():
    base_url = "http://localhost:7777/api"
    password = getpass.getpass("Password for admin: ")
    login_data = {"username": "admin", "password": password}

    # Login
    response = requests.post(f"{base_url}/auth/login", json=login_data)
    if response.status_code != 200:
        print(f"Login failed: {response.text}")
        return

    token = response.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    # Test /staff
    res = requests.get(f"{base_url}/staff", headers=headers)
    print(f"/staff: {res.status_code}")
    if res.status_code == 200:
        print(f"Count: {len(res.json())}")

    # Test /staff-transactions
    res = requests.get(f"{base_url}/staff-transactions?ledger_type=BANK", headers=headers)
    print(f"/staff-transactions?ledger_type=BANK: {res.status_code}")
    if res.status_code == 200:
        print(f"Transactions count: {len(res.json())}")
    else:
        print(f"Error: {res.text}")
    res = requests.get(f"{base_url}/ledger/BANK", headers=headers)
    print(f"/ledger/BANK: {res.status_code}")
    if res.status_code == 200:
        print(f"Data keys: {res.json().keys()}")
        print(f"Transactions count: {len(res.json().get('transactions', []))}")
    else:
        print(f"Error: {res.text}")


if __name__ == "__main__":
    test_api()
