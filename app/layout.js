import './globals.css';

export const metadata = {
  title: 'AI Home Camera',
  description: 'Automated Zone Surveillance with Telegram Notifications',
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}