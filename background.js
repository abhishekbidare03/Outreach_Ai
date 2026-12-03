'use strict';

// background.js — opens the side panel when the toolbar icon is clicked.
// All reading, drafting and inserting is driven from the side panel itself,
// so long AI calls never depend on the service worker staying alive.

function enablePanelOnClick() {
  chrome.sidePanel
    .setPanelBehavior({ openPanelOnActionClick: true })
    .catch(() => {});
}

chrome.runtime.onInstalled.addListener(enablePanelOnClick);
chrome.runtime.onStartup.addListener(enablePanelOnClick);
enablePanelOnClick();
