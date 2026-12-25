/** Shared look of the lazy channel and pack dialogs. */
export const HUB_DIALOG_STYLES = `
  :host {
    display: block;
  }
  dialog {
    width: 880px;
    max-width: calc(100vw - 24px);
    max-height: calc(100dvh - 36px);
    padding: 0;
    border: 1px solid #536944;
    border-radius: 14px;
    background: #1a251c;
    color: #e2ecdb;
    box-shadow: 0 20px 80px #0009;
    overflow: hidden;
  }
  dialog::backdrop {
    background: #08100bd4;
    backdrop-filter: blur(5px);
  }
  .shell {
    display: flex;
    flex-direction: column;
    max-height: calc(100dvh - 38px);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 16px 20px;
    border-bottom: 1px solid #314229;
  }
  h2 {
    margin: 2px 0 0;
    font-size: 18px;
    font-weight: 550;
  }
  h3 {
    margin: 0;
    font-size: 13px;
    font-weight: 600;
  }
  .body {
    display: flex;
    flex-direction: column;
    gap: 14px;
    padding: 16px 20px;
    overflow-y: auto;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .spread {
    justify-content: space-between;
  }
  .list {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .card {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 10px 12px;
    border: 1px solid #33452b;
    border-radius: 8px;
    background: #131b14;
    color: inherit;
    text-align: left;
    font-size: 12px;
  }
  .card.active {
    border-color: #c6e991;
  }
  .pill {
    padding: 2px 7px;
    border: 0;
    border-radius: 99px;
    background: #273722;
    color: #cfe9a7;
    font-size: 10px;
    font-weight: 600;
  }
  .pill.err {
    background: #47252b;
    color: #efb0b8;
  }
  .pill.on {
    background: #c6e991;
    color: #223019;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
  }
  .wide {
    grid-column: 1 / -1;
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: 11px;
    color: #b7cda5;
  }
  label.check {
    flex-direction: row;
    align-items: center;
    gap: 7px;
  }
  input:not([type='checkbox']),
  select,
  textarea {
    width: 100%;
    box-sizing: border-box;
    padding: 8px 10px;
    border: 1px solid #415638;
    border-radius: 7px;
    background: #0f1610;
    color: #e6efe0;
    font: inherit;
    font-size: 12px;
  }
  textarea {
    resize: vertical;
  }
  .muted {
    margin: 0;
    color: #9bb38b;
    font-size: 11px;
    overflow-wrap: anywhere;
  }
  .warning {
    margin: 0;
    color: #e7c381;
    font-size: 11px;
  }
  .error {
    margin: 0;
    padding: 8px 10px;
    border: 1px solid #75424b;
    border-radius: 7px;
    background: #2f1b20;
    color: #f0b5bd;
    font-size: 11px;
  }
  .button.danger {
    border: 1px solid #6b3842;
    background: #2d181d;
    color: #f2b4bc;
  }
  fieldset {
    margin: 0;
    padding: 10px 12px;
    border: 1px solid #33452b;
    border-radius: 8px;
  }
  legend {
    padding: 0 5px;
    font-size: 11px;
    color: #b7cda5;
  }
  @media (max-width: 600px) {
    .grid {
      grid-template-columns: minmax(0, 1fr);
    }
  }
`;
