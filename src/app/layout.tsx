import "./chat.css";
import "./globals.css";
import "./game.css";
import "./players.css";
import Client from "../components/Client";
export const metadata = {
  title: "Козёл · Карточный клуб",
  description: "Соберите друзей за карточным столом",
  icons: {
    icon: "/icon/favicon.svg", // или "/icon.png" / "/icon.svg"
  },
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
