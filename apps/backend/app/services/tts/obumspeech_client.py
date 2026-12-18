"""Backend-only ObumSpeech R15 client. No proxy, redirects, cookies or HTTP logging."""
import hashlib
import http.client
import io
import json
import os
import re
import stat
import wave
from pathlib import Path

PREFIX = "/api/speech/v1/"
DEFAULT_KEY = ".cache/obumspeech/r09/desktop.key"


class SpeechError(RuntimeError):
    def __init__(self, status=503):
        self.status = status if status in (422, 429) else 503
        super().__init__("Speech input invalid" if self.status == 422 else "Speech busy or unavailable")


def private_ipv4(value):
    import ipaddress
    ip=ipaddress.IPv4Address(value)
    if not any(ip in ipaddress.IPv4Network(cidr) for cidr in (
            '127.0.0.1/32','10.0.0.0/8','172.16.0.0/12','192.168.0.0/16')):
        raise ValueError('A private IPv4 address is required')
    return str(ip)


def connection(app):
    address=os.getenv('OBUMSPEECH_TLS_HOST')
    trust=os.getenv('OBUMSPEECH_TLS_CA_FILE')
    if address is None and trust is None:
        return http.client.HTTPConnection('127.0.0.1',8889,timeout=180)
    if not (address and trust and app):
        raise SpeechError()
    import ssl
    address=private_ipv4(address)
    path=Path(trust)
    info=path.lstat()
    if (not path.is_absolute() or not stat.S_ISREG(info.st_mode) or
        info.st_uid not in (0, os.getuid()) or info.st_mode & 0o022):
        raise SpeechError()
    # Do not trust system roots, proxies, redirects or an alternate transport.
    context=ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    context.minimum_version=ssl.TLSVersion.TLSv1_3
    context.load_verify_locations(cafile=str(path))
    return http.client.HTTPSConnection(address,8890,context=context,timeout=180)


def _send(route, payload=None, *, app=None, key_file=None, probe=False):
    if app is None:
        app = os.getenv("OBUMSPEECH_APP")
    key = key_file if key_file is not None else os.getenv("OBUMSPEECH_KEY_FILE")
    headers = {"Content-Type": "application/json"}
    if probe:
        headers["X-Obum-Probe"] = "1"
    if app is not None and (not key or not isinstance(app, str) or app == "desktop" or not re.fullmatch(r"[a-z][a-z0-9-]{0,40}", app)):
        raise SpeechError()
    path = Path(key) if key else Path.home()/DEFAULT_KEY
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_mode & 0o077 or info.st_uid != os.getuid() or info.st_size > 96:
            raise SpeechError()
        token = stream.read(97).decode("ascii").strip()
    if app is not None and token.partition(".")[0] != app:
        raise SpeechError()
    if not re.fullmatch(r"[a-z][a-z0-9-]{0,40}\.[a-zA-Z0-9_-]{43}", token):
        raise SpeechError()
    headers["Authorization"] = "Bearer " + token
    conn = connection(app)
    try:
        body = json.dumps(payload, ensure_ascii=False).encode() if payload is not None else None
        conn.request("POST" if body else "GET", PREFIX + route, body, headers)
        res = conn.getresponse()
        if res.status != 200:
            raise SpeechError(res.status)
        limit = 16_000_000 if body else 64_000
        data = res.read(limit+1)
        if len(data) > limit or str(len(data)) != res.getheader("Content-Length"):
            raise SpeechError()
        if not body:
            return json.loads(data)
        if (res.getheader("Content-Type") != "audio/wav"
                or res.getheader("X-Audio-SHA256") != hashlib.sha256(data).hexdigest()):
            raise SpeechError()
        with wave.open(io.BytesIO(data)) as wav:
            n = wav.getnframes()
            if wav.getparams()[:3] != (1, 2, 44100) or n < 1 or len(wav.readframes(n)) != n*2:
                raise SpeechError()
        return data
    except SpeechError:
        raise
    except Exception:
        raise SpeechError() from None
    finally:
        conn.close()


def voices(*, app=None, key_file=None, probe=False):
    try:
        return _send("voices", app=app, key_file=key_file, probe=probe)
    except (OSError, ValueError):
        raise SpeechError() from None


def render(text, locale="fi-FI", style="default", speed=1, *, app=None, key_file=None, probe=False):
    try:
        return _send("tts/render", dict(text=text, locale=locale, style=style, speed=speed),
                     app=app, key_file=key_file, probe=probe)
    except (OSError, ValueError):
        raise SpeechError() from None
