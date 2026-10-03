import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Noticed",
  description: "A shared board for the invisible labor of running a household.",
  icons: { icon: "/logo.svg", apple: "/logo.svg" },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#f4f4f6" },
    { media: "(prefers-color-scheme: dark)", color: "#0b0b0d" },
  ],
};

/**
 * Dark mode, driven by the OS preference and applied before first paint.
 *
 * Every dark style in the product — the token flips in le-studio.css and the
 * `dark:` variants in components — keys off `.dark` on the root. Nothing ever
 * set that class, so the whole dark theme was dead code and a dark-mode user
 * got the light app with a dark browser frame around it. This runs before
 * hydration so there is no flash of the wrong theme, and re-checks on the
 * media query so a system theme change applies without a reload.
 */
const THEME_SCRIPT = `(function(){try{
  var m=window.matchMedia("(prefers-color-scheme: dark)");
  var apply=function(){document.documentElement.classList.toggle("dark",m.matches);};
  apply();
  if(m.addEventListener)m.addEventListener("change",apply);
  else if(m.addListener)m.addListener(apply);
}catch(e){}})();`;

// Le Studio is the shared system across every app. Theme tokens are in
// le-studio.css and globals.css; this layout only provides the font + shell.
export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className="h-full antialiased"
      suppressHydrationWarning
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
