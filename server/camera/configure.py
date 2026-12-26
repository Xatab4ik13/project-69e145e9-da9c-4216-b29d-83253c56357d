"""Run interactively on the CRM server. Never pass a password on the command line."""
import getpass
import ipaddress
import json
import os
import sys
import tempfile
from stream import CONFIG, connect, av

if not sys.stdin.isatty():
    sys.exit("Запустите в интерактивном терминале.")
os.umask(0o077)
address = ipaddress.IPv4Address(sys.argv[1])
port = int(sys.argv[2])
if not 1 <= port <= 65535:
    sys.exit("Неверный порт.")
user = input("Логин для просмотра камер Hikvision: ").strip()
if not user or user.lower() == "admin":
    sys.exit("Создайте отдельного пользователя с правом просмотра.")
password = getpass.getpass("Пароль пользователя видеонаблюдения (ввод скрыт): ")
if not password:
    sys.exit("Пустой пароль.")
config = dict(endpoint=f"{address}:{port}", user=user, password=password)
try:
    with connect(config, 1) as video:
        next(video.decode(video=0))
except (av.error.HTTPUnauthorizedError, av.error.HTTPForbiddenError):
    sys.exit("Регистратор отклонил доступ. Проверьте логин, пароль и право просмотра.")
except Exception:
    sys.exit("Не удалось получить видео с первого канала. Настройки не сохранены.")
CONFIG.parent.mkdir(parents=True, mode=0o700, exist_ok=True)
with tempfile.NamedTemporaryFile(mode="w", dir=CONFIG.parent, delete=False) as f:
    json.dump(config, f)
os.replace(f.name, CONFIG)
CONFIG.with_suffix(".rejected").unlink(missing_ok=True)
print("Первый канал работает. Подключение сохранено.")
