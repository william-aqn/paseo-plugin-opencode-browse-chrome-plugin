import assert from "node:assert/strict";
import { test } from "node:test";
import { covers, isLocal, origins, siteOf } from "../server/sites.ts";
import { siteFrom } from "../shared/settings.ts";

test("cleans what a person types or pastes", () => {
  const typed = {
    "https://www.Example.com/a/page?x=1#y": "example.com",
    " example.com ": "example.com",
    "*.example.com": "example.com",
    "http://localhost:3000/": "localhost:3000",
    "[::1]:8080": "[::1]:8080",
    "пример.рф": "пример.рф",
    "два слова": undefined,
    "user:secret@example.com": undefined,
    "file:///etc/passwd": undefined,
    "*": undefined,
    "": undefined,
  };
  for (const [text, site] of Object.entries(typed)) assert.equal(siteFrom(text), site, text);
});

test("knows addresses of this computer and its network", () => {
  for (const host of [
    "localhost",
    "localhost.",
    "app.localhost",
    "127.0.0.1",
    "127.1",
    "2130706433",
    "0.0.0.0",
    "10.1.2.3",
    "172.20.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "[::1]",
    "[fd00::1]",
    "[fe80::1]",
    "[::ffff:192.168.1.1]",
    "router",
    "nas.local",
    "fritz.lan",
  ])
    assert.equal(isLocal(`http://${host}/`), true, host);
  for (const host of ["example.com", "8.8.8.8", "172.32.0.1", "local.example.com", "[2606:4700::1111]"])
    assert.equal(isLocal(`http://${host}/`), false, host);
});

test("asks about a site as a whole, and about a local address with its port", () => {
  assert.equal(siteOf("https://www.example.com/page"), "example.com");
  assert.equal(siteOf("https://mail.example.com:8443/"), "mail.example.com");
  assert.equal(siteOf("http://localhost/"), "localhost:80");
  assert.equal(siteOf("https://192.168.1.1/"), "192.168.1.1:443");
  assert.equal(siteOf("http://[::1]:3000/"), "[::1]:3000");
});

test("a site covers its subdomains and nothing else", () => {
  assert.equal(covers("example.com", "https://example.com/"), true);
  assert.equal(covers("example.com", "http://a.b.example.com:8080/"), true);
  assert.equal(covers("example.com", "https://badexample.com/"), false);
  assert.equal(covers("example.com", "https://example.com.evil.net/"), false);
  assert.equal(covers("example.com", "https://evil.net/example.com"), false);
  assert.equal(covers("example.com", "https://example.com@evil.net/"), false);
  assert.equal(covers("example.com", "ftp://example.com/"), false);
  assert.equal(covers("example.com", "about:blank"), false);
  assert.equal(covers("пример.рф", "https://www.xn--e1afmkfd.xn--p1ai/"), true);
});

test("a site with a port covers only that address", () => {
  assert.equal(covers("localhost:3000", "http://localhost:3000/a"), true);
  assert.equal(covers("localhost:3000", "http://localhost:3001/"), false);
  assert.equal(covers("localhost:80", "http://localhost/"), true);
  assert.equal(covers("localhost:80", "https://localhost/"), false);
  assert.equal(covers("nas.example.com:443", "https://nas.example.com/"), true);
  assert.equal(covers("nas.example.com:443", "https://a.nas.example.com/"), false);
  assert.equal(covers("192.168.1.1", "http://192.168.1.1:8080/"), true);
});

test("writes sites the way browse reads them", () => {
  assert.deepEqual(
    origins(["example.com", "nas.example.com:443", "localhost:80", "localhost:3000", "localhost", "8.8.8.8", "[::1]:80", "пример.рф", "a..b%"]),
    [
      "*.example.com",
      "nas.example.com:443",
      "http://localhost",
      "localhost:3000",
      "localhost",
      "8.8.8.8",
      "http://[::1]",
      "*.xn--e1afmkfd.xn--p1ai",
    ],
  );
});
