import {english} from "./i18n-en.js";

const storageKey = "wb-studio-language";
const han = /\p{Script=Han}/u;
const attributes = ["title", "placeholder", "aria-label", "alt"];
const callbacks = new Set();
let language = "zh-CN";
try {
    if (localStorage.getItem(storageKey) === "en") language = "en";
} catch { /* The embedded browser can run without persistent storage. */ }

export const locale = () => language;
export function onLanguageChange(callback) { callbacks.add(callback); }
export const displayImageName = name => name === "模拟示例 · synthetic_demo.tif" ? t(name) : name;

function translatedPart(text) {
    const key = text.trim();
    const indexes = [];
    const normalized = key.replace(/\{\d+\}/g, marker => `{${indexes.push(marker)-1}}`);
    if (!Object.hasOwn(english, normalized)) return text;
    const start = text.indexOf(key);
    const translated = english[normalized].replace(/\{(\d+)\}/g, (marker, index) => indexes[index] ?? marker);
    return text.slice(0, start) + translated + text.slice(start + key.length);
}

function translateMarkup(text) {
    if (!/<\/?[a-z]/i.test(text)) {
        return translatedPart(translateAttributes(text));
    }
    return text.split(/(<\/?[a-z][^<>]*>)/gi).map((part, index) => index % 2
        ? translateAttributes(part)
        : translatedPart(part)).join("");
}

function translateAttributes(text) {
    return text.replace(/\b(title|placeholder|aria-label|alt)="([^"]*)"/g,
        (_, name, value) => `${name}="${translatedPart(value)}"`);
}

export function t(text) {
    return language === "en" && han.test(text) ? translateMarkup(text) : text;
}

export function tr(parts, ...values) {
    if (language === "zh-CN") return parts.reduce((text, part, i) => text + part + (i < values.length ? values[i] : ""), "");
    const pattern = parts.map((part, i) => part + (i < values.length ? `{${i}}` : "")).join("");
    return translateMarkup(pattern).replace(/\{(\d+)\}/g, (token, index) => index < values.length ? values[index] : token);
}

const escapePattern = text => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const messagePatterns = Object.entries(english).filter(([key]) => key.includes("{0}")).map(([key, value]) => {
    const indexes = [];
    const re = key.split(/(\{\d+\})/).map(part => {
        if (!/^\{\d+\}$/.test(part)) return escapePattern(part);
        indexes.push(Number(part.slice(1, -1)));
        return "(.+?)";
    }).join("");
    return {pattern:new RegExp(`^${re}$`, "s"), indexes, value};
});

// Backend diagnostics and saved history are localized for display only.
export function localize(text) {
    if (language !== "en" || typeof text !== "string" || !han.test(text)) return text;
    if (Object.hasOwn(english, text)) return english[text];
    for (const separator of [" · ", "："]) {
        const index = text.indexOf(separator);
        if (index === -1) continue;
        const prefix = text.slice(0,index);
        const suffix = text.slice(index+separator.length);
        const translated = localize(suffix);
        if (translated !== suffix) return t(prefix) + (separator === "：" ? ": " : separator) + translated;
    }
    for (const {pattern,indexes,value} of messagePatterns) {
        const match = text.match(pattern);
        if (match) return value.replace(/\{(\d+)\}/g, (_, n) => match[indexes.indexOf(Number(n))+1]);
    }
    return text;
}

const staticLabels = [];
const walker = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT);
for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!han.test(node.data) || node.parentElement.closest("script, style, textarea")) continue;
    const source = node.data;
    const option = node.parentElement.closest("option:not([value])");
    if (option) option.value = option.textContent.trim();
    staticLabels.push(() => { if (node.isConnected) node.data = translatedPartForLocale(source); });
}
for (const node of document.querySelectorAll(attributes.map(name => `[${name}]`).join(","))) {
    for (const name of attributes) {
        const source = node.getAttribute(name);
        if (!source || !han.test(source)) continue;
        staticLabels.push(() => { if (node.isConnected) node.setAttribute(name, translatedPartForLocale(source)); });
    }
}
function translatedPartForLocale(text) { return language === "en" ? translatedPart(text) : text; }

const toggle = document.querySelector("#studio-language");
function refresh() {
    document.documentElement.lang = language;
    toggle.value = language;
    staticLabels.forEach(update => update());
}
function change(value) {
    if (language === value) return;
    language = value;
    refresh();
    callbacks.forEach(callback => callback());
}
toggle.addEventListener("change", () => {
    change(toggle.value);
    try { localStorage.setItem(storageKey, language); } catch { /* Session preference remains active. */ }
});
window.addEventListener("storage", event => {
    if (event.key === storageKey) change(event.newValue === "en" ? "en" : "zh-CN");
});
refresh();
