def test_swift_validation_is_human_readable_and_optional(client, owner):
    response = client.post(
        "/api/v1/institutions",
        json={"name": "Sample Bank", "country_code": "IN", "bic": "svg"},
    )
    assert response.status_code == 422
    message = response.json()["error"]["details"][0]["msg"]
    assert "8 or 11" in message and "HDFCINBB" in message and "pattern" not in message
    response = client.post(
        "/api/v1/institutions",
        json={"name": "Sample Bank", "country_code": "IN", "bic": "   "},
    )
    assert response.status_code == 201 and response.json()["bic"] is None


def test_bank_details_normalise_and_survive_directory_reload(client, owner):
    response = client.post(
        "/api/v1/institutions",
        json={
            "name": "Example Bank",
            "country_code": "AE",
            "bic": " hdfc inbb ",
            "supported_currencies": ["inr", "AED", "INR"],
            "website": "www.example-bank.com",
            "notes": "Dubai branch",
        },
    )
    assert response.status_code == 201, response.text
    saved = response.json()
    assert saved["bic"] == "HDFCINBB" and saved["supported_currencies"] == [
        "INR",
        "AED",
    ]
    assert (
        saved["website"] == "https://www.example-bank.com/"
        and saved["notes"] == "Dubai branch"
    )
    loaded = client.get(
        "/api/v1/institutions", params={"country": "AE", "q": "Example Bank"}
    ).json()["items"]
    assert (
        len(loaded) == 1
        and loaded[0]["website"] == saved["website"]
        and loaded[0]["notes"] == "Dubai branch"
    )
    invalid = client.post(
        "/api/v1/institutions",
        json={
            "name": "Bad Site",
            "country_code": "AE",
            "website": "javascript:alert(1)",
        },
    )
    assert invalid.status_code == 422
    invalid = client.post(
        "/api/v1/institutions",
        json={
            "name": "Bad Currency",
            "country_code": "AE",
            "supported_currencies": ["rupees"],
        },
    )
    assert invalid.status_code == 422
