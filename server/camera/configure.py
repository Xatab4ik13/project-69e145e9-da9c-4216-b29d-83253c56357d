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
if sys.argv[1:] == ["--resume"]:
    if not pending.is_file() or pending.stat().st_mode & 0o077:
        sys.exit("Нет незавершённой настройки.")
    config = json.loads(pending.read_text())
else:
    if not sys.stdin.isatty():
        sys.exit("Запустите в интерактивном терминале.")
    address = ipaddress.IPv4Address(sys.argv[1])
    port = int(sys.argv[2])
    if not 1 <= port <= 65535:
        sys.exit("Неверный порт.")
    user = sys.argv[3] if len(sys.argv) == 4 else input("Логин для просмотра камер Hikvision: ").strip()
    if not user or user.lower() == "admin":
        sys.exit("Создайте отдельного пользователя с правом просмотра.")
    password = getpass.getpass(f"Пароль Hikvision для {user} (ввод скрыт): ")
    if not password:
        sys.exit("Пустой пароль.")
    config = dict(endpoint=f"{address}:{port}", user=user, password=password)
    CONFIG.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", dir=CONFIG.parent, delete=False) as f:
        json.dump(config, f)
    os.replace(f.name, pending)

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
