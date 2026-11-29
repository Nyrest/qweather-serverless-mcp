import { HeadContent, Scripts, createRootRoute } from '@tanstack/react-router'

import appCss from '../styles.css?url'

/** Applies the stored theme and time-of-day sky before first paint so there is no flash. */
const preload = `try{var d=document.documentElement,t=localStorage.getItem('qweather-theme');d.dataset.theme=t==='light'||t==='dark'?t:'system';var h=new Date().getHours();d.dataset.sky=h>=5&&h<8?'dawn':h>=8&&h<17?'day':h>=17&&h<20?'dusk':'night'}catch(e){}`

const favicon = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#4b7bff"/><stop offset="1" stop-color="#1fc3ec"/></linearGradient></defs><rect width="40" height="40" rx="12" fill="url(#g)"/><circle cx="15" cy="15" r="5.2" fill="#ffd66b"/><path d="M13.5 30.5h14.2a5.3 5.3 0 0 0 .6-10.56 7.2 7.2 0 0 0-13.6 1.7 4.45 4.45 0 0 0-1.2 8.86z" fill="#fff"/></svg>')}`

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
      { name: 'color-scheme', content: 'light dark' },
      { title: 'QWeather MCP' },
    ],
    links: [
      { rel: 'stylesheet', href: appCss },
      { rel: 'icon', href: favicon },
    ],
  }),
  shellComponent: RootDocument,
})

function RootDocument({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: preload }} />
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  )
}
