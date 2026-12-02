import { permanentRedirect } from 'next/navigation';

// Список менеджеров переехал во вкладку «Лиги» (переключатель «Менеджеры»).
export default function ManagersPage() {
  permanentRedirect('/leagues?tab=managers');
}
