import importlib.util
s=importlib.util.spec_from_file_location('upload','scripts/manager-refreshed-version-upload.py')
m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
c=m.Client('synthetic-test-value-not-a-real-token')
for method,path in [('POST',m.SCRIPT+'/deployments'),('POST',m.ROOT+'/d1/database/'+m.p.DB+'/query'),('POST',m.ROOT+'/workers/workers'),('DELETE',m.VERSIONS),('GET','/accounts/production'),('PUT',m.VERSIONS),('POST',m.VERSIONS)]:
    try:c.request(method,path,body={} if method=='POST' else None)
    except ValueError:continue
    raise AssertionError('Forbidden path accepted')
assert len(m.WRITES)==3 and m.VERSIONS+'?deploy=false' in m.WRITES
class Inventory:
    active_version = m.p.ROLLBACK_VERSION
    def request(self, method, path):
        assert method == 'GET'
        return {
            m.ROOT+'/d1/database/'+m.p.DB: {
                'uuid': m.p.DB, 'name': 'bw-manager-invitations-synthetic-staging',
                'num_tables': 14, 'read_replication': {'mode': 'disabled'},
            },
            m.ZONE_ROOT: {
                'id': m.ZONE, 'account': {'id': m.p.ACCOUNT}, 'name': 'thebedesk-test.win',
            },
            m.SCRIPT+'/deployments': [{
                'id': m.p.ROLLBACK_DEPLOYMENT,
                'versions': [{'version_id': self.active_version, 'percentage': 100}],
            }],
            m.SCRIPT+'/subdomain': {'enabled': False, 'previews_enabled': False},
            m.ROOT+'/workers/domains': [],
            m.ZONE_ROOT+'/workers/routes': [],
            m.ZONE_ROOT+'/dns_records': [],
            m.ROOT+'/access/apps': [{}],
            m.ROOT+'/access/policies': [{}],
            m.ROOT+'/access/identity_providers': [{}],
            m.ROOT+'/access/organizations': {},
            m.VERSIONS: [{'id': m.p.ROLLBACK_VERSION}],
        }[path]
from unittest.mock import patch
inventory = Inventory()
with patch.object(m.access_checks, 'verify_access') as verify_access:
    assert m.inventory(inventory) == {m.p.ROLLBACK_VERSION}
    verify_access.assert_called_once()
    inventory.active_version = 'unexpected-version'
    try:
        m.inventory(inventory)
    except ValueError as exc:
        assert 'rollback deployment differs' in str(exc)
    else:
        raise AssertionError('Unexpected active Worker accepted')
print('Offline write boundary and live rollback baseline checks passed')
