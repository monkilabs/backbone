---
id: {{id}}
risk: {{risk}}
owner: {{owner}}
depends_on: []
---

# {{title}}

## Purpose

OPEN: who needs this, and what can they do with it?

## Way in

- {{prefix}}-1  OPEN: how does somebody get here from the start page?

<!-- Name the page and what they press. One test walks this path: a direct link proves that the page
     exists, not that anybody can find it. Delete this section if nobody opens the unit themselves. -->

## Requirements

<!-- One testable sentence each: when something happens, the system does something.
     Name the number, the rounding and what happens exactly at the edge: whoever
     writes the test sees only this file and the contract. Never reuse an ID. A test
     in acceptance/ starts its title with the ID it proves.
     Name behaviour only, not how the code does it: that detail goes stale first. The language, the
     framework and the model belong in a decision record. -->

- {{prefix}}-2  When …, …

## Stored data

OPEN: what does it keep, where, under which name, in what form and for how long?

- {{prefix}}-3  Data that the last release stored can still be read.

<!-- A database, a file and a visitor's browser all count. Delete this section when it keeps nothing.
     Code that is written again and picks another name loses the data, and every other test still
     passes. That is what {{prefix}}-3 is for: start its test from a stored example. When something is
     deleted is a requirement too. Migrations go in migrations/, beside this file. -->

<!-- Add the sections that have something to say:

## Always true      what holds for every input ({{prefix}}-A1, {{prefix}}-A2), each with a property-based test
## Limits           speed, size, rate and cost, as numbers; each one has an ID and a test
## Signals          the events and metrics it emits, with an ID and a test; dashboards depend on their names
## Judged by eye    what no test can check, and the approved picture to hold it to; no IDs here
## Not covered      what someone might expect here and won't find, also what old code did by accident
## Why              links to decision records, and what was tried and dropped

     Requirements that stand in a spec several apps share: name it in the front matter instead, such
     as `shared: "@monkilabs/backbone/specs/rate-limit@<version>"`. Texts, translations and pictures go
     in content/, beside this file: a rebuild keeps them. -->
