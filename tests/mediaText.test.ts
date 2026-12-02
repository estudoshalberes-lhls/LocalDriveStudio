import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  findActiveLrcIndex,
  formatLrcTimestamp,
  isLrcExtension,
  parseLrcText,
  serializeLrcText,
} from '../src/utils/lrc';
import {
  findActiveSubtitleCue,
  isSubtitleExtension,
  parseSubtitleText,
} from '../src/utils/subtitles';

describe('LRC lyrics', () => {
  it('formats timestamps as [mm:ss.cc] and clamps invalid input', () => {
    assert.equal(formatLrcTimestamp(0), '[00:00.00]');
    assert.equal(formatLrcTimestamp(83.456), '[01:23.45]');
    assert.equal(formatLrcTimestamp(-5), '[00:00.00]');
    assert.equal(formatLrcTimestamp(Number.NaN), '[00:00.00]');
  });

  it('parses metadata, offsets, multi-timestamp lines and sorts by time', () => {
    const doc = parseLrcText(
      '﻿[ti:Canção]\r\n[ar:Artista]\n[offset:500]\n[00:10.50][00:30.00]Refrão\n[00:05.1]Intro\n[00:20]\nsem tempo\n'
    );
    assert.equal(doc.title, 'Canção');
    assert.equal(doc.artist, 'Artista');
    assert.equal(doc.offsetMs, 500);
    assert.deepEqual(
      doc.lines.map((l) => [l.timeSec, l.text]),
      [
        [5.6, 'Intro'],
        [11, 'Refrão'],
        [20.5, '♪'],
        [30.5, 'Refrão'],
      ]
    );
  });

  it('finds the active line with binary search', () => {
    const { lines } = parseLrcText('[00:01.00]a\n[00:05.00]b\n[00:09.00]c');
    assert.equal(findActiveLrcIndex([], 3), -1);
    assert.equal(findActiveLrcIndex(lines, 0.5), -1);
    assert.equal(findActiveLrcIndex(lines, 1), 0);
    assert.equal(findActiveLrcIndex(lines, 6), 1);
    assert.equal(findActiveLrcIndex(lines, 100), 2);
  });

  it('round-trips through serializeLrcText', () => {
    const text = serializeLrcText(
      [
        { timeSec: 12.5, text: ' segunda ' },
        { timeSec: 2, text: 'primeira' },
      ],
      { title: 'T', artist: ' ' }
    );
    assert.equal(text, '[ti:T]\n[00:02.00] primeira\n[00:12.50] segunda\n');
    const parsed = parseLrcText(text);
    assert.equal(parsed.title, 'T');
    assert.deepEqual(parsed.lines.map((l) => l.text), ['primeira', 'segunda']);
    assert.equal(isLrcExtension('LRC'), true);
    assert.equal(isLrcExtension('txt'), false);
  });
});

describe('SRT / VTT subtitles', () => {
  it('parses SRT cues, strips formatting tags and skips invalid blocks', () => {
    const srt = [
      '1',
      '00:00:01,000 --> 00:00:03,500',
      '<i>Olá</i> mundo',
      '',
      '2',
      '00:00:05,000 --> 00:00:04,000',
      'tempo invertido',
      '',
      '3',
      '00:00:06,250 --> 00:00:08,000',
      '{\\an8}Linha 1',
      '<b>Linha 2</b>',
    ].join('\r\n');
    const cues = parseSubtitleText(srt, 'srt');
    assert.equal(cues.length, 2);
    assert.deepEqual(cues[0], { id: 1, start: 1, end: 3.5, text: 'Olá mundo' });
    assert.equal(cues[1].start, 6.25);
    assert.equal(cues[1].text, 'Linha 1\nLinha 2');
  });

  it('parses WEBVTT with short timestamps, settings and NOTE blocks', () => {
    const vtt =
      'WEBVTT\n\nNOTE comentário\n\n00:01.000 --> 00:02.000 align:start\n<v Ana>Oi</v>\n\n01:00:00.5 --> 01:00:01\nfim';
    const cues = parseSubtitleText(vtt);
    assert.equal(cues.length, 2);
    assert.equal(cues[0].text, 'Oi');
    assert.equal(cues[1].start, 3600.5);
    assert.equal(findActiveSubtitleCue(cues, 1.5)?.text, 'Oi');
    assert.equal(findActiveSubtitleCue(cues, 10), null);
    assert.equal(findActiveSubtitleCue([], 1), null);
    assert.equal(isSubtitleExtension('VTT'), true);
    assert.equal(isSubtitleExtension('ass'), true);
    assert.equal(isSubtitleExtension('sub'), false);
  });
});

