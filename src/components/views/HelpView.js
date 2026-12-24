import { html, css, LitElement } from '../../assets/lit-core-3.3.3.min.js';
import { unifiedPageStyles } from './sharedPageStyles.js';

export class HelpView extends LitElement {
    static styles = [
        unifiedPageStyles,
        css`
            .shortcut-grid {
                display: grid;
                grid-template-columns: 1fr 1fr;
                gap: var(--space-sm);
            }

            .shortcut-row {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: var(--space-sm);
                padding: var(--space-sm);
                border: 1px solid var(--border);
                border-radius: var(--radius-sm);
                background: var(--bg-elevated);
            }

            .shortcut-label {
                color: var(--text-secondary);
                font-size: var(--font-size-xs);
            }

            .shortcut-keys {
                display: inline-flex;
                gap: 4px;
                flex-wrap: wrap;
                justify-content: flex-end;
            }

            .key {
                border: 1px solid var(--border);
                border-radius: var(--radius-sm);
                padding: 2px 6px;
                font-size: var(--font-size-xs);
                color: var(--text-primary);
                background: var(--bg-surface);
                font-family: var(--font-mono);
            }

            .list {
                display: grid;
                gap: var(--space-sm);
            }

            .list-item {
                padding: var(--space-sm);
                border: 1px solid var(--border);
                border-radius: var(--radius-sm);
                color: var(--text-secondary);
                font-size: var(--font-size-sm);
                line-height: 1.45;
                background: var(--bg-elevated);
            }

            .link-row {
                display: flex;
                flex-wrap: wrap;
                gap: var(--space-sm);
            }

            .link-button {
                border: 1px solid var(--border);
                border-radius: var(--radius-sm);
                padding: 8px 10px;
                background: var(--bg-elevated);
                color: var(--text-primary);
                font-size: var(--font-size-sm);
                cursor: pointer;
                transition: border-color var(--transition), color var(--transition), background var(--transition);
            }

            .link-button:hover {
                color: var(--text-primary);
                border-color: var(--accent);
                background: rgba(63, 125, 229, 0.14);
            }

            @media (max-width: 820px) {
                .shortcut-grid {
                    grid-template-columns: 1fr;
                }
            }
        `,
    ];

    static properties = {
        onExternalLinkClick: { type: Function },
        keybinds: { type: Object },
    };

    constructor() {
        super();
        this.onExternalLinkClick = () => {};
        this.keybinds = this.getDefaultKeybinds();
        this._loadKeybinds();
    }

    async _loadKeybinds() {
        try {
            const shortcutState = await contextHalo.storage.getShortcutState();
            if (shortcutState?.success !== true) throw new Error(shortcutState?.error || 'Could not load shortcuts.');
            this.keybinds = shortcutState.data || this.keybinds;
            this.requestUpdate();
        } catch (error) {
            console.error('Error loading keybinds:', error);
        }
    }

    getDefaultKeybinds() {
        return {
            moveUp: 'Ctrl+Up',
            moveDown: 'Ctrl+Down',
            moveLeft: 'Ctrl+Left',
            moveRight: 'Ctrl+Right',
            toggleVisibility: 'Ctrl+\\',
            toggleClickThrough: 'Ctrl+M',
            nextStep: 'Ctrl+Enter',
            previousResponse: 'Ctrl+[',
            nextResponse: 'Ctrl+]',
            scrollUp: 'Ctrl+Shift+Up',
            scrollDown: 'Ctrl+Shift+Down',
        };
    }

    _formatKeybind(keybind) {
        return keybind.split('+').map(key => html`<span class="key">${key}</span>`);
    }

    _open(url) {
        this.onExternalLinkClick(url);
    }

    render() {
        const shortcutRows = [
            ['Move Window Up', this.keybinds.moveUp],
            ['Move Window Down', this.keybinds.moveDown],
            ['Move Window Left', this.keybinds.moveLeft],
            ['Move Window Right', this.keybinds.moveRight],
            ['Toggle Visibility', this.keybinds.toggleVisibility],
            ['Toggle Click-through', this.keybinds.toggleClickThrough],
            ['Start session / Send screen now', this.keybinds.nextStep],
            ['Previous Response', this.keybinds.previousResponse],
            ['Next Response', this.keybinds.nextResponse],
            ['Scroll Response Up', this.keybinds.scrollUp],
            ['Scroll Response Down', this.keybinds.scrollDown],
        ];

        return html`
            <div class="unified-page">
                <div class="unified-wrap">
                    <h1 class="page-title">Help</h1>

                    <section class="surface">
                        <h2 class="surface-title">ContextHalo project</h2>
                        <div class="link-row">
                            <button class="link-button" @click=${() => this._open('https://github.com/AaryaMody1301/ContextHalo')}>GitHub</button>
                            <button class="link-button" @click=${() => this._open('https://github.com/AaryaMody1301/ContextHalo/issues')}>Report an issue</button>
                        </div>
                    </section>

                    <section class="surface">
                        <h2 class="surface-title">Keyboard Shortcuts</h2>
                        <p class="form-help">Hide keeps capture running. Restore with your visibility shortcut or the ContextHalo notification-area icon. If the icon is unavailable, Hide minimizes to the taskbar. Click-through, Minimize and End are separate actions.</p>
                        <div class="shortcut-grid">
                            ${shortcutRows.map(([label, keys]) => html`
                                <div class="shortcut-row">
                                    <span class="shortcut-label">${label}</span>
                                    <span class="shortcut-keys">${this._formatKeybind(keys)}</span>
                                </div>
                            `)}
                        </div>
                    </section>
                </div>
            </div>
        `;
    }
}

customElements.define('help-view', HelpView);
