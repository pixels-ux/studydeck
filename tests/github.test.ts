import { expect, test } from 'bun:test'
import { rawFileUrl, repoName } from '../src/shared/github'

test('a repo is recognised from a short name or a link', () => {
  expect(repoName('owner/repo')).toBe('owner/repo')
  expect(repoName('  owner/repo  ')).toBe('owner/repo')
  expect(repoName('https://github.com/owner/repo')).toBe('owner/repo')
  expect(repoName('http://www.github.com/owner/repo')).toBe('owner/repo')
  expect(repoName('github.com/owner/repo')).toBe('owner/repo')
})

test('a trailing slash or a .git end is dropped', () => {
  expect(repoName('https://github.com/owner/repo/')).toBe('owner/repo')
  expect(repoName('owner/repo/')).toBe('owner/repo')
  expect(repoName('https://github.com/owner/repo.git')).toBe('owner/repo')
  expect(repoName('https://github.com/owner/repo.git/')).toBe('owner/repo')
  expect(repoName('owner/repo.git/')).toBe('owner/repo')
})

test('a link that is not a repo gives nothing', () => {
  expect(repoName('')).toBe('')
  expect(repoName('owner')).toBe('')
  expect(repoName('https://github.com/owner')).toBe('')
  expect(repoName('https://github.com/owner/repo/tree/main/notes')).toBe('')
})

test('a file path is encoded part by part', () => {
  expect(rawFileUrl('owner/repo', 'notes/chapter 6.md')).toBe(
    'https://raw.githubusercontent.com/owner/repo/HEAD/notes/chapter%206.md',
  )
  expect(rawFileUrl('owner/repo', 'notes/unit#4.md')).toBe(
    'https://raw.githubusercontent.com/owner/repo/HEAD/notes/unit%234.md',
  )
})

test('a branch is used when given, and HEAD when it is empty', () => {
  expect(rawFileUrl('owner/repo', 'notes/a.md', '')).toBe(
    'https://raw.githubusercontent.com/owner/repo/HEAD/notes/a.md',
  )
  expect(rawFileUrl('owner/repo', 'notes/a.md', '  ')).toBe(
    'https://raw.githubusercontent.com/owner/repo/HEAD/notes/a.md',
  )
  expect(rawFileUrl('owner/repo', 'notes/a.md', 'gh-pages')).toBe(
    'https://raw.githubusercontent.com/owner/repo/gh-pages/notes/a.md',
  )
  expect(rawFileUrl('owner/repo', 'notes/a b.md', 'feature/chapter 6')).toBe(
    'https://raw.githubusercontent.com/owner/repo/feature/chapter%206/notes/a%20b.md',
  )
})
