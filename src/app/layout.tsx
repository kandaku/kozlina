import "./globals.css";
import "./game.css";
import Client from "../components/Client";
export const metadata = {
  title: "Козёл · Карточный клуб",
  description: "Соберите друзей за карточным столом",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru">
      <body>
        <Client />
        {children}
      </body>
    </html>
  );
}
