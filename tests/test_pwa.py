# Манифест и service worker отдаются с корня сайта с правильными типами
def test_manifest(client):
    resp = client.get("/manifest.webmanifest")
    assert resp.status_code == 200
    assert resp.content_type.startswith("application/manifest+json")
    assert resp.json["display"] == "standalone"
    assert any(icon.get("purpose") == "maskable" for icon in resp.json["icons"])


def test_service_worker(client):
    resp = client.get("/sw.js")
    assert resp.status_code == 200
    assert resp.content_type.startswith("text/javascript")
    assert resp.headers["Service-Worker-Allowed"] == "/"


# Иконки из манифеста на месте
def test_icons(client):
    for icon in client.get("/manifest.webmanifest").json["icons"]:
        assert client.get(icon["src"]).status_code == 200
    assert client.get("/static/icons/icon-180.png").status_code == 200
