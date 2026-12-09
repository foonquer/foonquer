import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router';
import { router } from './router';
import './styles/global.css';

// 새 버전이 배포되면 서비스 워커(registerType autoUpdate)가 바로 바뀐다. 처음 설치가 아니라 교체일 때 한 번 다시 불러
// 앱을 한 번만 열어도 새 화면이 뜨게 한다 (전에는 다음에 열 때부터 바뀌었다)
if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (reloaded) return;
    reloaded = true;
    window.location.reload();
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
