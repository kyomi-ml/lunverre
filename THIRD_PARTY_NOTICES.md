# Third-party notices

Lunverre ships the following components. The portable and installed programs extract license files alongside the runtime under `licenses`.

| Component | Origin | License file in package |
| --- | --- | --- |
| React, React DOM, Scheduler | [Meta](https://github.com/facebook/react) | react.txt, react-dom.txt, scheduler.txt |
| Liquid Glass | [Bilal Abdullah Gürşen](https://github.com/bilalgursen/liquid-glass) | Liquid-Glass.txt |
| UI SDK | [UI SDK Core](https://www.npmjs.com/package/@ui-sdk/core) and [React bindings](https://www.npmjs.com/package/@ui-sdk/react) | @ui-sdk-core.txt, @ui-sdk-react.txt |
| Tailwind CSS | [Tailwind Labs](https://github.com/tailwindlabs/tailwindcss) | tailwindcss.txt |
| Lucide icons | [Lucide](https://lucide.dev/license) | lucide-react.txt |
| Node.js | [Node.js contributors](https://github.com/nodejs/node) | Node.txt, including third-party notices |
| SQLite3 Multiple Ciphers and Node bindings | [better-sqlite3-multiple-ciphers](https://github.com/m4heshd/better-sqlite3-multiple-ciphers) and [Node-API](https://github.com/nodejs/node-addon-api) | better-sqlite3-multiple-ciphers.txt, node-addon-api.txt |
| Microsoft Edge WebView2 | [Microsoft](https://www.nuget.org/packages/Microsoft.Web.WebView2) | LICENSE.txt, NOTICE.txt |

The source tree retains the original MIT notices for Liquid Glass and Jakub Antalik’s glass wave renderer. Local changes adapt rendering and motion to Lunverre. The Microsoft Evergreen bootstrapper is included for installations without a compatible WebView2 Runtime. Microsoft terms apply to that component.

The application uses MIT-licensed code from the NFA Hub project. Original notices are preserved in [LICENSE](LICENSE). Microsoft and Windows are trademarks of the Microsoft group of companies. The project is independently maintained.
