'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,'../.github/workflows',file),'utf8').replace(/\r\n/g,'\n');
test('both native jobs consume the same CI dependency artifact and publish pins a tested graph before release',()=>{
 const y=read('build.yml');
 assert.match(y,/mac:\n    needs: dependencies/);assert.match(y,/windows:\n    needs: dependencies/);
 assert.equal((y.match(/name: dependency-lock/g)||[]).length,4);
 assert.equal((y.match(/npm ci --no-audit --no-fund --prefer-offline/g)||[]).length,2);
 const publish=y.slice(y.indexOf('  publish:'));
 assert.match(publish,/needs: \[mac, windows\]/);assert.match(publish,/github\.ref == 'refs\/heads\/main' && github\.event_name != 'pull_request'/);
 assert.match(publish,/git cat-file -e HEAD:package-lock\.json/);
 assert.match(publish,/git diff --cached --name-only/);assert.match(publish,/git push origin HEAD:refs\/heads\/main/);
 assert.doesNotMatch(publish,/git push[^\n]*--force/);
 assert.match(publish,/gh workflow run build\.yml --repo "\$GITHUB_REPOSITORY" --ref main/);
 assert.match(publish,/if: steps\.pin_lock\.outputs\.publish == 'true'\n        id: publish/);
});
test('trusted merge workflow cannot execute PR content and requires the exact owner head and tested base',()=>{
 const y=read('merge-verified.yml');
 for(const s of ['.actor.login == $owner','.user.login == $owner','.head.repo.full_name == $repo','.head.sha == $head','.base.ref == "main"','--match-head-commit "$head"','Both native builds must succeed','Main advanced since the tested merge base'])assert.ok(y.includes(s),s);
 assert.doesNotMatch(y,/actions\/checkout|actions\/download-artifact|--admin/);
});
test('release reconciliation dispatches missing main builds or retries current terminal builds once',()=>{
 const y=read('reconcile-release.yml');
 assert.match(y,/head_sha=\$head/);assert.match(y,/\.head_branch == "main"/);assert.match(y,/\.event == "push" or \.event == "workflow_dispatch"/);
 assert.ok(y.includes('.status != "completed" or .conclusion == "success"'));assert.ok(y.includes('"$attempt" == 1'));assert.ok(y.includes('"$conclusion" == failure || "$conclusion" == cancelled'));assert.ok(y.includes('gh run rerun "$id" --repo "$REPO"'));assert.ok(y.includes('bounded retry exhausted'));assert.match(y,/gh workflow run build\.yml --repo "\$REPO" --ref main/);
 assert.doesNotMatch(y,/contents: write|git push|gh pr merge/);
});

test('only the strict verified merge workflow handles successful PR builds',()=>{
 assert.equal(fs.existsSync(path.join(__dirname,'../.github/workflows/merge.yml')),false);
 const y=read('merge-verified.yml');
 assert.equal(fs.existsSync(path.join(__dirname,'../.github/workflows/verified-merge.yml')),false);
 assert.match(y,/workflow_dispatch:/);assert.ok(y.includes('inputs.run_id'));assert.ok(y.includes('.run_attempt == $attempt'));assert.ok(y.includes('.name == "dependencies" and .conclusion == "success"'));
 assert.match(y,/secrets\.AUTOMSG_RELEASE_TOKEN \|\| github\.token/);
 assert.match(y,/if \[\[ "\$USE_PAT" != true \]\]; then/);
 assert.match(y,/gh workflow run build\.yml --repo "\$REPO" --ref main/);
});


test('publication permits verified ancestors but rejects rewritten history and older channel releases',()=>{
 const y=read('build.yml'),publish=y.slice(y.indexOf('  publish:'));
 const pin=publish.slice(publish.indexOf('id: pin_lock'),publish.indexOf('      - run: node scripts/build-version.cjs'));
 assert.ok(pin.indexOf('git cat-file -e HEAD:package-lock.json')<pin.indexOf('Main advanced before lockfile pin'));
 assert.ok(publish.includes('compare/$GITHUB_SHA...$main'));
 assert.ok(publish.includes('"$relation" != ahead && "$relation" != identical'));
 assert.ok(publish.includes('node scripts/release-guard.cjs "$tag"'));
 assert.ok(publish.includes('A newer release already exists in this channel'));
 assert.ok(publish.includes('verify_main_ancestry\n          gh release edit "$tag" --draft=false'));
 assert.doesNotMatch(publish,/Superseded main commit; skip publication/);
});


test('CI builds and tests exactly once per native platform on Node.js 26',()=>{
 const y=read('build.yml');assert.equal((y.match(/node-version: 26/g)||[]).length,4);
 assert.doesNotMatch(y,/node-version: 24|node24-/);assert.equal((y.match(/- run: npm test/g)||[]).length,2);
 const file=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
 assert.ok(file('scripts/build-lite-mac.sh').includes('--node-version | grep'));assert.ok(file('scripts/build-lite-win.ps1').includes('--verify-node-major 26'));
 assert.ok(file('scripts/hot-package.cjs').includes("compatibility=['lite',26,"));
});


test('owner PR reconciliation retries only bounded cancelled Mac runner attempts without executing PR content',()=>{
 const y=read('reconcile-release.yml'),pr=y.slice(y.indexOf('  retry-owner-pr:'));
 for(const value of ['.user.login == $owner','.head.repo.full_name == $repo','.head.sha == $head','.pull_requests[0].base.sha == $base','.run_attempt == 1 or .run_attempt == 2','.name == "mac" and .conclusion == "cancelled"','.name == "windows" and .conclusion == "success"','all(.jobs[]; .conclusion != "failure")','gh run rerun "$id" --repo "$REPO"'])assert.ok(pr.includes(value),value);
 assert.doesNotMatch(pr,/actions\/checkout|gh pr merge|--failed/);
});
