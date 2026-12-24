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
    folder = tmp_path / "bundle"
    folder.mkdir()
    video = folder / "demo.mp4"
    video.write_bytes(b"fake")
    client = biliup.Biliup(SimpleNamespace(reviewed_package=lambda _: (video, fields)))
    monkeypatch.setattr(biliup, "vault", lambda: tmp_path / "session.dat")
    monkeypatch.setattr(biliup, "protect", lambda text: "sealed:" + text)
    monkeypatch.setattr(biliup, "restore", lambda text: text.removeprefix("sealed:"))
    client.calls = []

    def cli(work, *args, **kwargs):
        client.calls.append(args)
        if args[1] == "login":
            (work / "session.json").write_text("dummy")
            return {}
        if args[:2] == ("video", "status"):
            return dict(bvid="BV1234567890", state_desc="退回", reject_reason="test")
        if args[1] == "status":
            return dict(uid=123, logged_in=True, online_verified=True)
        if args[1] == "upload-file":
            return dict(account_mid=123, videos=[dict(filename="demo")])
        if "--dry-run" in args:
            return dict(dry_run=True, preview=dict(precheck=dict(valid=True)))
        if getattr(client, "fail", False):
            raise RuntimeError("private error")
        return dict(submitted=True, response=dict(code=0), bvid="BV1234567890")

    monkeypatch.setattr(client, "_cli", cli)
    return client


def test_sign_in(client, tmp_path):
    assert client.request("bili_status", {})["login"] == "out"
    assert client.request("bili_login", dict(remember=True))["remember"]
    client.session = None
    assert client.request("bili_status", {})["uid"] == "123"
    client.request("bili_logout", {})
    assert list(tmp_path.iterdir()) == [tmp_path / "bundle"]


def test_restart_and_audit(client, tmp_path):
    from desktop.backend.launcher.video_studio import VideoStudio

    client.request("bili_login", dict(remember=True))
    data = dict(uid="123", id="one", confirm=True)
    client.request("bili_stage", data)
    assert client.request("bili_history", {})["posts"][0]["posting"] == "ready"

    def restart():
        new = VideoStudio(None).creator
        new._cli = client._cli
        return new

    second = restart()
    assert second.request("bili_restore", data)["posting"] is None
    uploaded = second.request("bili_upload", data)
    third = restart()
    assert third.request("bili_restore", data)["ticket"] == uploaded["ticket"]
    assert third.request("bili_upload", data) == uploaded
    assert sum("upload-file" in c for c in client.calls) == 1
    assert (
        third.request("bili_publish", dict(data, ticket=uploaded["ticket"]))["posting"]
        == "submitted"
    )
    fourth = restart()
    assert fourth.request("bili_audit", data)["audit"] == "退回"
    assert fourth.request("bili_history", {})["posts"][0]["reason"] == "test"
    with pytest.raises(ValueError, match="duplicate"):
        fourth.request("bili_restore", data)
    fourth.request("bili_forget", data)
    assert not fourth.request("bili_history", {})["posts"]
    assert (tmp_path / "bundle/demo.mp4").exists()


def test_changed_package_cannot_resume(client, tmp_path):
    client.request("bili_stage", dict(uid="123", id="one", confirm=True))
    (tmp_path / "bundle/demo.mp4").write_bytes(b"modified")
    with pytest.raises(ValueError, match="changed"):
        client.request("bili_restore", dict(id="one"))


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


def test_resume_only_confirmed_parts(client, monkeypatch):
    import httpx
    from desktop.backend.launcher import transfer

    client._stage("one", "123")
    row = client._load("one")
    row.update(nonce="abc")
    login = {"token_info": {"mid": 123}, "cookie_info": {"cookies": []}}
    parts = []

    def handler(req):
        if req.method == "GET":
            return httpx.Response(
                200,
                json=dict(
                    endpoint="//up.bilivideo.com",
                    upos_uri="upos://video.mp4",
                    auth="private",
                    chunk_size=2,
                    biz_id=1,
                ),
            )
        if req.method == "PUT":
            parts.append(req.content)
            if len(parts) == 2:
                return httpx.Response(403)
            return httpx.Response(200)
        return httpx.Response(200, json=dict(upload_id="abc", OK=1))

    with httpx.Client(transport=httpx.MockTransport(handler)) as transport:
        with pytest.raises(ValueError, match="expired"):
            transfer.upload(client, row, login, transport)
        saved = client._load("one")
        assert saved["sent"] == 2
        assert "private" not in str(client._history("bili_history", {}))
        transfer.upload(client, saved, login, transport)
        assert parts == [b"fa", b"ke", b"ke"]
        assert saved["posting"] == "uploaded"
        assert not client.calls
