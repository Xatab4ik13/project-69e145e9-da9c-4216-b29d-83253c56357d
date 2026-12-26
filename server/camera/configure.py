"""Run interactively on the CRM server. Never pass a password on the command line."""
import getpass
import ipaddress
import json
import os
import sys
import tempfile
from stream import CONFIG, av, connect, frames

os.umask(0o077)
pending = CONFIG.with_suffix(".pending")


def save_pending(data):
    with tempfile.NamedTemporaryFile(mode="w", dir=CONFIG.parent, delete=False) as f:
        json.dump(data, f)
    os.replace(f.name, pending)


def port_number(value):
    if not value.isdecimal() or not 1 <= int(value) <= 65535:
        sys.exit("Неверный порт.")
    return int(value)


if sys.argv[1:2] == ["--resume"]:
    if len(sys.argv) != 2 and not (len(sys.argv) == 4 and sys.argv[2] in ("--port", "--tunnel-port")):
        sys.exit("configure.py --resume [--port PORT | --tunnel-port PORT]")
    if not pending.is_file() or pending.stat().st_mode & 0o077:
        sys.exit("Нет незавершённой настройки.")
    config = json.loads(pending.read_text())
    if len(sys.argv) == 4:
        # Only the original host or an explicitly selected loopback tunnel.
        address = ipaddress.IPv4Address(config["endpoint"].split(":")[0])
        if sys.argv[2] == "--tunnel-port":
            address = ipaddress.IPv4Address("127.0.0.1")
        config["endpoint"] = f"{address}:{port_number(sys.argv[3])}"
        save_pending(config)
else:
    if not sys.stdin.isatty():
        sys.exit("Запустите в интерактивном терминале.")
    if len(sys.argv) not in (3, 4):
        sys.exit("configure.py IPv4 PORT [USER]")
    address = ipaddress.IPv4Address(sys.argv[1])
    port = port_number(sys.argv[2])
    user = sys.argv[3] if len(sys.argv) == 4 else input("Логин для просмотра камер Hikvision: ").strip()
    if not user or user.lower() == "admin":
        sys.exit("Создайте отдельного пользователя с правом просмотра.")
    password = getpass.getpass(f"Пароль Hikvision для {user} (ввод скрыт): ")
    if not password:
        sys.exit("Пустой пароль.")
    config = dict(endpoint=f"{address}:{port}", user=user, password=password)
    CONFIG.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
    save_pending(config)

phase = "RTSP"
try:
    with connect(config, 1) as video:
        phase = "decode"
        print("RTSP OK, video tracks:", len(video.streams.video), flush=True)
        image = next(frames(video))
        print("First frame:", image.width, image.height, flush=True)
except (av.error.HTTPUnauthorizedError, av.error.HTTPForbiddenError):
    pending.unlink(missing_ok=True)
    sys.exit("Регистратор отклонил доступ. Проверьте логин, пароль и право просмотра.")
except Exception as exc:
    # Do not expose exception messages, URLs, logs or credentials.
    print(phase, type(exc).__name__, getattr(exc, "errno", None))
    sys.exit("Видео не получено. Защищённый черновик можно проверить командой --resume.")
os.replace(pending, CONFIG)
CONFIG.with_suffix(".rejected").unlink(missing_ok=True)
print("Первый канал работает. Подключение сохранено.")
