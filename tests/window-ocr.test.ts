import assert from 'node:assert/strict';
import test from 'node:test';
import {windowOcrCommand} from '../src/desktop/window-ocr';

test('window OCR finds Windows installations without requiring a PATH refresh',()=>{
  const executable='C:\\Program Files\\Tesseract-OCR\\tesseract.exe';
  assert.equal(windowOcrCommand('win32',{ProgramFiles:'C:\\Program Files'},path=>path===executable),executable);
  const perUser='C:\\Users\\User\\AppData\\Local\\Programs\\Tesseract-OCR\\tesseract.exe';
  assert.equal(windowOcrCommand('win32',{LOCALAPPDATA:'C:\\Users\\User\\AppData\\Local'},path=>path===perUser),perUser);
});

test('window OCR supports explicit Windows paths and absolute PATH entries',()=>{
  const executable='D:\\OCR Tools\\tesseract.exe';
  assert.equal(windowOcrCommand('win32',{AGENT007_TESSERACT_PATH:executable},path=>path===executable),executable);
  assert.equal(windowOcrCommand('win32',{Path:'.;relative;"D:\\OCR Tools"'},path=>path===executable),executable);
  assert.throws(()=>windowOcrCommand('win32',{AGENT007_TESSERACT_PATH:'relative.exe'},()=>true),/absolute path/);
  assert.throws(()=>windowOcrCommand('win32',{PATH:'.;relative'},()=>true),/Install Tesseract/);
  assert.throws(()=>windowOcrCommand('win32',{AGENT007_TESSERACT_PATH:executable},()=>false),/absolute path/);
});

test('Linux keeps its existing OCR executable',()=>{
  assert.equal(windowOcrCommand('linux',{AGENT007_TESSERACT_PATH:'C:\\custom.exe'},()=>true),'/usr/bin/tesseract');
});
