"""容器配置入口。部署配置只读挂载，密钥内容不进入命令参数或环境变量。"""
import argparse,json,pathlib,sys
import server

def arguments(config):
    allowed={'data','model','current_person_model','realtime_person_model','realtime_refiner_model','file_frame_person_model','helmet_model','bundled_models','api','tenant','signing_key_file','relay_credential_file','face_models','port','host','origins','imports','ollama','behavior_model','behavior_digest','behavior_gpu_layers','behavior_mode','streams','provider','encoder'}
    if not isinstance(config,dict) or set(config)-allowed:raise ValueError('节点配置包含未知字段')
    if 'behavior_mode' in config and config['behavior_mode'] not in ('candidate','validated'):raise ValueError('行为模式必须为candidate或validated')
    if 'bundled_models' in config and config['bundled_models'] not in ('auto','disabled'):raise ValueError('内置模型默认选择须为auto或disabled')
    for key in ('data','model','api','tenant','signing_key_file'):
        if not isinstance(config.get(key),str) or not config[key]:raise ValueError('节点配置缺少必填字段：'+key)
    result=[]
    for key,value in config.items():
        if key=='origins':
            if not isinstance(value,list) or not all(isinstance(x,str) for x in value):raise ValueError('origins必须是字符串数组')
            for origin in value:result.extend(['--origin',origin])
        elif value is not None:
            if not isinstance(value,(str,int)) or isinstance(value,bool):raise ValueError('节点配置字段类型无效：'+key)
            result.extend(['--'+key.replace('_','-'),str(value)])
    return result

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--config',required=True);args=parser.parse_args()
    config=json.loads(pathlib.Path(args.config).read_text(encoding='utf-8-sig'))
    sys.argv=[sys.argv[0],*arguments(config)];server.main()
