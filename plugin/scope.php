<?php
// Read-only path attestation for File Station, under the stock WebGUI session
// and POST CSRF gate. This endpoint never reads contents of share files.
declare(strict_types=1);

const UFS_ROOT = '/mnt/user';
const UFS_GATE = '/plugins/unraid-file-station/__ASSETS__/scope.php';

function ufs_reply(int $status, array $body): void {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    echo json_encode($body, JSON_INVALID_UTF8_SUBSTITUTE | JSON_UNESCAPED_UNICODE);
    exit;
}

function ufs_component(string $name): bool {
    return $name!=='' && $name!=='.' && $name!=='..' && strlen($name)<=255 &&
        !str_contains($name,'/') && preg_match('/[\x00-\x1f\x7f\x{fffd}]/u',$name)===0;
}

function ufs_under(string $path, string $root): bool {
    return $path===$root || str_starts_with($path,$root.'/');
}

function ufs_link_pool(string $path): string {
    // system.LOCATION is native, trusted OS metadata. Invoke the fixed
    // read-only utility with literal arguments, never a shell.
    if (!function_exists('proc_open')) return '';
    foreach (['/usr/bin/getfattr','/bin/getfattr'] as $binary) {
        if (!is_executable($binary)) continue;
        $process=@proc_open([$binary,'--no-dereference','--absolute-names','--only-values',
            '-n','system.LOCATION','--',$path],[0=>['file','/dev/null','r'],1=>['pipe','w'],
            2=>['file','/dev/null','w']],$pipes);
        if (!is_resource($process)) return '';
        $text=stream_get_contents($pipes[1],128);
        fclose($pipes[1]);
        return proc_close($process)===0 && is_string($text)?trim($text):'';
    }
    return '';
}

function ufs_mounts(): ?array {
    // Compare actual mount points, including same-device bind mounts.
    $data=@file_get_contents('/proc/self/mountinfo',false,null,0,2097153);
    if (!is_string($data) || strlen($data)>2097152 || !str_ends_with($data,"\n")) return null;
    $result=[];
    foreach (explode("\n",rtrim($data,"\n")) as $line) {
        $fields=explode(' ',$line,6);
        if (count($fields)!==6 || !str_starts_with($fields[4],'/')) return null;
        $result[]=strtr($fields[4],['\040'=>' ','\011'=>"\t",'\012'=>"\n",'\134'=>"\\"]);
    }
    return $result;
}

function ufs_mount_safe(string $path, string $base, bool $tree, array $mounts, bool $atBase=false): bool {
    foreach ($mounts as $mount) {
        if (!ufs_under($mount,$base) || ($mount===$base && $atBase)) continue;
        if (ufs_under($path,$mount) || ($tree && ufs_under($mount,$path))) return false;
    }
    return true;
}

function ufs_stat(string $p): ?array {
    clearstatcache(true);
    $st=@lstat($p);
    return is_array($st)?$st:null;
}
function ufs_type(?array $st): int {return ($st['mode']??0)&0170000;}

function ufs_inspect(string $path, string $kind, array $shares, array $devices, array $mounts): ?array {
    $isTree=$kind==='tree';
    $expected=$kind==='file'?0100000:0040000;
    if ($path===UFS_ROOT) return (!$isTree && $expected===0040000)?ufs_stat(UFS_ROOT):null;
    if (!ufs_under($path,UFS_ROOT) || strlen($path)>4095) return null;
    $names=explode('/',substr($path,strlen(UFS_ROOT)+1));
    if (count($names)>30) return null;
    foreach ($names as $part) if (!ufs_component($part)) return null;
    $share=$names[0];
    if (!isset($shares[$share]) || !is_array($shares[$share])) return null;
    $exclusive=in_array((string)($shares[$share]['exclusive']??''),['yes','1'],true);
    $base=UFS_ROOT;
    $logical=UFS_ROOT.'/'.$share;
    $candidate=$logical;
    $st=ufs_stat($candidate);
    if ($exclusive && ufs_type($st)===0120000) {
        // Only the OS-managed exclusive-share hop may leave FUSE, and only
        // for viewing this share. Never accept an arbitrary physical route.
        $pool=(string)($shares[$share]['cachePool']??'');
        $device=$devices[$pool]??[];
        if (!preg_match('/^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,99}$/D',$pool) ||
            in_array($pool,['user','user0','rootshare','disks','remotes','addons'],true) ||
            !in_array($device['type']??'',['Data','Cache'],true) ||
            ($device['fsStatus']??'')!=='Mounted' || (int)($device['luksState']??9)>=2) return null;
        $candidate='/mnt/'.$pool.'/'.$share;
        $link=@readlink($logical);
        if (!in_array($link,[$candidate,'../'.$pool.'/'.$share],true) || ufs_link_pool($logical)!==$pool ||
            @realpath($logical)!==$candidate || @realpath($candidate)!==$candidate) return null;
        $base=$candidate;
        $st=ufs_stat($candidate);
    } elseif ($exclusive) {
        // A configured exclusive share must present a confirmed native link.
        return null;
    }
    // Currently no recursive operation is prepared across exclusive share
    // paths. Non-recursive regular-file reads still use the logical URL.
    if ($isTree && $exclusive) return null;
    if (ufs_type($st)!==0040000 || @realpath($candidate)!==$candidate ||
        !ufs_mount_safe($candidate,$base,false,$mounts,true)) return null;
    foreach (array_slice($names,1) as $part) {
        if (ufs_type($st)!==0040000) return null;
        $candidate.='/'.$part;
        $st=ufs_stat($candidate);
        if (ufs_type($st)===0120000 || @realpath($candidate)!==$candidate) return null;
    }
    if (ufs_type($st)!==$expected || !ufs_mount_safe($path,UFS_ROOT,$isTree,$mounts,true) ||
        !ufs_mount_safe($candidate,$base,$isTree,$mounts,true)) return null;
    return $st;
}

// The stock auto_prepend_file rejects bad POST CSRF tokens before this script
// and strips a valid token. Guard the method/entry as well; no GET interface.
if (($_SERVER['REQUEST_METHOD']??'')!=='POST') ufs_reply(405,['ok'=>false]);
if (!function_exists('csrf_terminate') || ($_SERVER['SCRIPT_NAME']??'')!==UFS_GATE ||
    !empty($_SERVER['PATH_INFO'])) ufs_reply(403,['ok'=>false]);

$docroot=dirname(__DIR__,3);
$release=@parse_ini_file('/etc/unraid-version');
if (($release['version']??'')!=='7.4.1') ufs_reply(409,['ok'=>false]);
$var=@parse_ini_file($docroot.'/state/var.ini');
if (!is_array($var) || ($var['mdState']??'')!=='STARTED' || ($var['shareUser']??'')!=='e') {
    ufs_reply(200,['ok'=>false,'reason'=>'offline']);
}
// RAW preserves property values and the wrapping quotes of Unraid's section headers.
$rawShares=@parse_ini_file($docroot.'/state/shares.ini',true,INI_SCANNER_RAW);
$shares=[];
if (!is_array($rawShares)) ufs_reply(200,['ok'=>false,'reason'=>'catalog']);
foreach ($rawShares as $key=>$cfg) {
    $name=(string)$key;
    if (strlen($name)>=2 && $name[0]==='"' && str_ends_with($name,'"')) $name=substr($name,1,-1);
    if (!is_array($cfg) || !ufs_component($name) || str_contains($name,'"') ||
        array_key_exists($name,$shares)) ufs_reply(200,['ok'=>false,'reason'=>'catalog']);
    $shares[$name]=$cfg;
}
$devices=@parse_ini_file($docroot.'/state/disks.ini',true,INI_SCANNER_RAW);
$mounts=ufs_mounts();
if (!is_array($shares) || !is_array($devices) || $mounts===null ||
    @realpath(UFS_ROOT)!==UFS_ROOT || ufs_type(ufs_stat(UFS_ROOT))!==0040000) {
    ufs_reply(200,['ok'=>false,'reason'=>'offline']);
}
$op=$_POST['op']??'';
if ($op==='shares') {
    if (count($shares)>10000) ufs_reply(200,['ok'=>false,'reason'=>'limit']);
    $rows=[];
    foreach ($shares as $name=>$cfg) {
        $name=(string)$name;
        if (!is_array($cfg) || !ufs_component($name)) continue;
        $st=ufs_inspect(UFS_ROOT.'/'.$name,'dir',$shares,$devices,$mounts);
        if ($st===null) continue;
        $rows[]=[$name,in_array((string)($cfg['exclusive']??''),['yes','1'],true),
            (int)$st['mtime'],decoct($st['mode']&07777)];
    }
    if ($shares && !$rows) ufs_reply(200,['ok'=>false,'reason'=>'catalog']);
    ufs_reply(200,['ok'=>true,'rows'=>$rows]);
}
if ($op==='verify') {
    $encoded=$_POST['items']??null;
    if (!is_string($encoded) || strlen($encoded)>440000) ufs_reply(400,['ok'=>false]);
    $items=json_decode($encoded,true,6);
    if (!is_array($items) || !array_is_list($items) || !$items || count($items)>102) {
        ufs_reply(400,['ok'=>false]);
    }
    foreach ($items as $item) {
        if (!is_array($item) || !array_is_list($item) || count($item)!==2 ||
            !is_string($item[0]) || !in_array($item[1],['dir','tree','file'],true)) {
            ufs_reply(400,['ok'=>false]);
        }
        if (ufs_inspect($item[0],$item[1],$shares,$devices,$mounts)===null) {
            ufs_reply(200,['ok'=>false,'reason'=>'path']);
        }
    }
    ufs_reply(200,['ok'=>true]);
}
ufs_reply(400,['ok'=>false]);
