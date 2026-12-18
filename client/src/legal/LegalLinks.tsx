import { Link } from 'react-router-dom';

/** Ссылки на правовые страницы для подвала экранов. */
export function LegalLinks({ className = '' }: { className?: string }) {
  return (
    <nav aria-label="Правовая информация" className={`flex flex-wrap justify-center gap-x-4 gap-y-1 ${className}`}>
      <Link to="/privacy" className="underline-offset-4 hover:underline">
        Конфиденциальность
      </Link>
      <Link to="/terms" className="underline-offset-4 hover:underline">
        Соглашение
      </Link>
      <Link to="/cookies" className="underline-offset-4 hover:underline">
        Cookies
      </Link>
      <Link to="/contacts" className="underline-offset-4 hover:underline">
        Контакты
      </Link>
    </nav>
  );
}
