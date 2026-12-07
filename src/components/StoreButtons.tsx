// Кнопки App Store и RuStore с официальными логотипами.
export function AppleLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
      <path d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701" />
    </svg>
  );
}

// Знак из официальной кнопки: https://www.rustore.ru/help/icons/logo-color-light.svg
export function RuStoreLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="8 8 24 24" className={className} aria-hidden>
      <path d="M9.68808 30.3141C11.3762 32 14.0898 32 19.5209 32H20.4791C25.9102 32 28.6238 32 30.3119 30.3141C32 28.6282 32 25.912 32 20.4796V19.5204C32 14.088 32 11.3718 30.3119 9.68592C28.6238 8 25.9064 8 20.4791 8H19.5209C14.0898 8 11.3724 8 9.68808 9.68592C8 11.3756 8 14.0918 8 19.5204V20.4796C8 25.912 8 28.6282 9.68808 30.3141Z" fill="#0077FF" />
      <path fillRule="evenodd" clipRule="evenodd" d="M26.5283 23.9528L24.9076 23.5482C24.713 23.492 24.5745 23.3159 24.567 23.1136L24.3649 17.1454C24.305 16.3549 23.7211 15.7255 23.1072 15.5419C23.0735 15.5307 23.0361 15.5419 23.0174 15.5756C22.9949 15.6056 23.0062 15.6468 23.0324 15.6693C23.1821 15.7854 23.6013 16.1676 23.6013 16.827V24.6309C23.6013 25.3839 22.8864 25.9384 22.1528 25.7548L20.5058 25.3427C20.3224 25.279 20.1952 25.1104 20.1914 24.9119L19.9893 18.9437C19.9294 18.1532 19.3455 17.5238 18.7317 17.3402C18.698 17.329 18.6606 17.3402 18.6418 17.3739C18.6194 17.4039 18.6306 17.4451 18.6568 17.4676C18.8065 17.5837 19.2257 17.9659 19.2257 18.6253V25.1292V26.4292C19.2257 27.1822 18.5146 27.7367 17.781 27.5531L13.1322 26.3917C12.4846 26.2306 12.0317 25.6499 12.0317 24.9868V17.1716C12.0317 16.4186 12.7429 15.8641 13.4765 16.0477L16.4073 16.7783V15.3696C16.4073 14.6165 17.1184 14.062 17.8521 14.2456L20.7828 14.9762V13.5675C20.7828 12.8145 21.494 12.26 22.2276 12.4436L26.8764 13.605C27.5239 13.7661 27.9768 14.3468 27.9768 15.0099V22.8251C27.9768 23.5781 27.2657 24.1326 26.532 23.949" fill="white" />
    </svg>
  );
}

const BTN =
  "inline-flex items-center gap-2 rounded-lg border border-foreground bg-background px-4 py-1.5 font-semibold leading-tight";

// Приложение в App Store.
export const APP_STORE_URL =
  "https://apps.apple.com/ru/app/aquarius-%D0%B0%D0%B2%D1%82%D0%BE%D0%BC%D0%BE%D0%B9%D0%BA%D0%B0/id6835844181";

export function AppStoreButton({ className = "" }: { className?: string }) {
  return (
    <a href={APP_STORE_URL} target="_blank" rel="noopener noreferrer" className={`${BTN} ${className}`}>
      <AppleLogo className="h-6 w-6 shrink-0" />
      <span className="flex flex-col text-left"><span className="text-[10px] font-normal">Загрузите в</span>App Store</span>
    </a>
  );
}

export const RUSTORE_URL = "https://www.rustore.ru/catalog/app/ru.aquariuswash.app";

export function RuStoreButton({ className = "" }: { className?: string }) {
  return (
    <a href={RUSTORE_URL} className={`${BTN} ${className}`}>
      <RuStoreLogo className="h-6 w-6 shrink-0" />
      <span className="flex flex-col text-left"><span className="text-[10px] font-normal">Скачать из</span>RuStore</span>
    </a>
  );
}
