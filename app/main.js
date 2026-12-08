const { app, BrowserWindow, protocol, net, shell, Menu } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');

const SITE = app.isPackaged ? path.join(__dirname, 'site') : path.join(__dirname, '..');

// Le site est servi sur app://kioviewer/ plutôt qu'en file:// : origine stable pour la mémoire du navigateur
protocol.registerSchemesAsPrivileged([
    { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

if (!app.requestSingleInstanceLock()) app.quit();

function createWindow() {
    const win = new BrowserWindow({
        width: 1440,
        height: 900,
        minWidth: 960,
        minHeight: 640,
        backgroundColor: '#101a16',
        title: 'KioViewer',
        icon: path.join(__dirname, 'icon.png'),
        show: false,
        webPreferences: {
            contextIsolation: true,
            sandbox: true,
        },
    });

    win.once('ready-to-show', () => win.show());

    win.webContents.setWindowOpenHandler(({ url }) => {
        if (/^https?:/.test(url)) shell.openExternal(url);
        return { action: 'deny' };
    });
    win.webContents.on('will-navigate', (e, url) => {
        if (!url.startsWith('app://')) {
            e.preventDefault();
            if (/^https?:/.test(url)) shell.openExternal(url);
        }
    });

    win.loadURL('app://kioviewer/index.html');
    return win;
}

app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0];
    if (win) {
        if (win.isMinimized()) win.restore();
        win.focus();
    }
});

app.whenReady().then(() => {
    protocol.handle('app', (request) => {
        const { pathname } = new URL(request.url);
        const file = path.normalize(path.join(SITE, decodeURIComponent(pathname)));
        if (!file.startsWith(SITE)) return new Response('Not found', { status: 404 });
        return net.fetch(pathToFileURL(file).toString());
    });

    Menu.setApplicationMenu(null);
    createWindow();
});

app.on('window-all-closed', () => app.quit());
