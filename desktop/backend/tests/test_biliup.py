from types import SimpleNamespace
import pytest
from desktop.backend.launcher import biliup


@pytest.fixture
def client(tmp_path, monkeypatch):
    fields = dict(
        tags="test，demo",
        category="17",
        title="video",
        rights="original",
        description="",
    )
    client = biliup.Biliup(
        SimpleNamespace(reviewed_package=lambda _: (tmp_path / "demo.mp4", fields))
    )
    monkeypatch.setattr(biliup, "vault", lambda: tmp_path / "session.dat")
    monkeypatch.setattr(biliup, "protect", lambda text: "sealed:" + text)
    monkeypatch.setattr(biliup, "restore", lambda text: text.removeprefix("sealed:"))
    client.calls = []

    def cli(work, *args, **kwargs):
        client.calls.append(args)
        if args[1] == "login":
            (work / "session.json").write_text("dummy")
            return {}
        if args[1] == "status":
            return dict(uid=123, logged_in=True, online_verified=True)
        if args[1] == "upload-file":
            return dict(account_mid=123, videos=[dict(filename="demo")])
        if "--dry-run" in args:
            return dict(dry_run=True, preview=dict(precheck=dict(valid=True)))
        if getattr(client, "fail", False):
            raise RuntimeError("private error")
        return dict(submitted=True, response=dict(code=0), bvid="BV123")

    monkeypatch.setattr(client, "_cli", cli)
    return client


def test_sign_in(client, tmp_path):
    assert client.request("bili_status", {})["login"] == "out"
    assert client.request("bili_login", dict(remember=True))["remember"]
    client.session = None
    assert client.request("bili_status", {})["uid"] == "123"
    client.request("bili_logout", {})
    assert not list(tmp_path.iterdir())


@pytest.mark.parametrize("fail", [False, True])
def test_confirm_each_item(client, fail):
    client.request("bili_login", {})
    data = dict(id="one", uid="123")
    with pytest.raises(ValueError, match="confirm"):
        client.request("bili_upload", data)
    data["confirm"] = True
    result = client.request("bili_upload", data)
    assert all("publish" not in call for call in client.calls)
    data["ticket"] = result["ticket"]
    with pytest.raises(ValueError, match="account"):
        client.request("bili_publish", dict(data, uid="999"))
    with pytest.raises(ValueError, match="account"):
        client.request("bili_publish", dict(data, id="two"))
    with pytest.raises(ValueError, match="confirm"):
        client.request("bili_publish", dict(data, confirm=False))
    client.fail = fail
    assert client.request("bili_publish", data)["posting"] == (
        "uncertain" if fail else "submitted"
    )
    with pytest.raises(ValueError, match="duplicate"):
        client.request("bili_publish", data)
    assert [call[-1] for call in client.calls if "publish" in call] == [
        "--dry-run",
        "--yes",
    ]


def test_unverified_and_private_error(client, monkeypatch):
    client.request("bili_login", {})
    monkeypatch.setattr(
        client,
        "_cli",
        lambda *a, **k: dict(logged_in=True, uid=123, online_verified=False),
    )
    assert client.request("bili_status", {}) == {"login": "unknown"}
    monkeypatch.setattr(
        client, "_cli", lambda *a, **k: (_ for _ in ()).throw(RuntimeError("secret"))
    )
    with pytest.raises(ValueError, match="^unknown$"):
        client.request("bili_status", {})
